import { COLLECTIONS, getCollection } from "../../config/db.js";
import { toObjectId } from "../../utils/validators.js";

export async function getUserDashboardAnalytics(userId) {
  const _userId = toObjectId(userId, "userId");
  const ordersCol = getCollection(COLLECTIONS.ORDERS);
  const usersCol = getCollection(COLLECTIONS.USERS);
  const reviewsCol = getCollection(COLLECTIONS.REVIEWS);

  const [orderStatsArr, userDoc, recentOrders, recentReviews] = await Promise.all([
    ordersCol
      .aggregate([
        { $match: { buyerId: _userId } },
        {
          $group: {
            _id: null,
            totalOrders: { $sum: 1 },
            totalSpent: {
              $sum: {
                $cond: [{ $eq: ["$paymentStatus", "paid"] }, "$amount", 0],
              },
            },
          },
        },
      ])
      .toArray(),
    usersCol.findOne({ _id: _userId }, { projection: { wishlist: 1 } }),
    ordersCol
      .aggregate([
        { $match: { buyerId: _userId } },
        { $sort: { createdAt: -1 } },
        { $limit: 5 },
        {
          $lookup: {
            from: COLLECTIONS.LISTINGS,
            localField: "listingId",
            foreignField: "_id",
            as: "listing",
            pipeline: [{ $project: { title: 1, images: 1, price: 1 } }],
          },
        },
        { $unwind: { path: "$listing", preserveNullAndEmptyArrays: true } },
      ])
      .toArray(),
    reviewsCol
      .aggregate([
        { $match: { reviewerId: _userId } },
        { $sort: { createdAt: -1 } },
        { $limit: 5 },
      ])
      .toArray(),
  ]);

  const stats = orderStatsArr[0] || { totalOrders: 0, totalSpent: 0 };
  return {
    totalOrders: stats.totalOrders,
    totalSpent: stats.totalSpent,
    wishlistCount: Array.isArray(userDoc?.wishlist) ? userDoc.wishlist.length : 0,
    recentOrders,
    recentReviews,
  };
}

export async function getSellerDashboardAnalytics(sellerId) {
  const _sellerId = toObjectId(sellerId, "sellerId");
  const listingsCol = getCollection(COLLECTIONS.LISTINGS);
  const ordersCol = getCollection(COLLECTIONS.ORDERS);

  const [listingStats, orderStatsArr, monthlyRevenueTrends, recentOrders] = await Promise.all([
    listingsCol
      .aggregate([
        { $match: { sellerId: _sellerId, status: { $ne: "removed" } } },
        { $group: { _id: "$status", count: { $sum: 1 } } },
      ])
      .toArray(),
    ordersCol
      .aggregate([
        { $match: { sellerId: _sellerId } },
        {
          $group: {
            _id: null,
            ordersReceived: { $sum: 1 },
            salesRevenue: {
              $sum: {
                $cond: [{ $eq: ["$paymentStatus", "paid"] }, "$amount", 0],
              },
            },
            pendingShipments: {
              $sum: {
                $cond: [
                  {
                    $and: [
                      { $eq: ["$paymentStatus", "paid"] },
                      { $eq: ["$status", "confirmed"] },
                    ],
                  },
                  1,
                  0,
                ],
              },
            },
          },
        },
      ])
      .toArray(),
    ordersCol
      .aggregate([
        { $match: { sellerId: _sellerId, paymentStatus: "paid" } },
        {
          $group: {
            _id: { $dateToString: { format: "%Y-%m", date: "$createdAt" } },
            revenue: { $sum: "$amount" },
            orders: { $sum: 1 },
          },
        },
        { $sort: { _id: 1 } },
        { $project: { _id: 0, month: "$_id", revenue: 1, orders: 1 } },
      ])
      .toArray(),
    ordersCol
      .aggregate([
        { $match: { sellerId: _sellerId } },
        { $sort: { createdAt: -1 } },
        { $limit: 5 },
        {
          $lookup: {
            from: COLLECTIONS.LISTINGS,
            localField: "listingId",
            foreignField: "_id",
            as: "listing",
            pipeline: [{ $project: { title: 1, price: 1 } }],
          },
        },
        { $unwind: { path: "$listing", preserveNullAndEmptyArrays: true } },
      ])
      .toArray(),
  ]);

  const statusCounts = { active: 0, pending: 0, sold: 0, rejected: 0 };
  let totalListings = 0;
  for (const row of listingStats) {
    totalListings += row.count;
    if (row._id === "approved" || row._id === "active") {
      statusCounts.active += row.count;
    } else if (row._id in statusCounts) {
      statusCounts[row._id] += row.count;
    }
  }

  const orderSummary = orderStatsArr[0] || {
    ordersReceived: 0,
    salesRevenue: 0,
    pendingShipments: 0,
  };

  return {
    totalListings,
    listingsByStatus: statusCounts,
    ordersReceived: orderSummary.ordersReceived,
    salesRevenue: orderSummary.salesRevenue,
    pendingShipments: orderSummary.pendingShipments,
    monthlyRevenueTrends,
    recentOrders,
  };
}

export async function getAdminDashboardAnalytics() {
  const usersCol = getCollection(COLLECTIONS.USERS);
  const listingsCol = getCollection(COLLECTIONS.LISTINGS);
  const ordersCol = getCollection(COLLECTIONS.ORDERS);
  const appsCol = getCollection(COLLECTIONS.SELLER_APPLICATIONS);

  const [
    userCounts,
    listingStatusDist,
    orderTotals,
    monthlyListingTrends,
    monthlyOrderTrends,
    popularCategories,
    applicationTrends,
  ] = await Promise.all([
    usersCol
      .aggregate([
        {
          $group: {
            _id: null,
            totalUsers: { $sum: 1 },
            totalBuyers: { $sum: { $cond: [{ $eq: ["$role", "user"] }, 1, 0] } },
            totalSellers: { $sum: { $cond: [{ $eq: ["$role", "seller"] }, 1, 0] } },
            pendingSellers: {
              $sum: {
                $cond: [
                  { $and: [{ $eq: ["$role", "seller"] }, { $eq: ["$sellerStatus", "pending"] }] },
                  1,
                  0,
                ],
              },
            },
            approvedSellers: {
              $sum: {
                $cond: [
                  { $and: [{ $eq: ["$role", "seller"] }, { $eq: ["$sellerStatus", "approved"] }] },
                  1,
                  0,
                ],
              },
            },
          },
        },
      ])
      .toArray(),
    listingsCol
      .aggregate([
        { $group: { _id: "$status", count: { $sum: 1 } } },
        { $project: { _id: 0, status: "$_id", count: 1 } },
      ])
      .toArray(),
    ordersCol
      .aggregate([
        {
          $group: {
            _id: null,
            totalOrders: { $sum: 1 },
            totalRevenue: {
              $sum: { $cond: [{ $eq: ["$paymentStatus", "paid"] }, "$amount", 0] },
            },
          },
        },
      ])
      .toArray(),
    listingsCol
      .aggregate([
        {
          $group: {
            _id: { $dateToString: { format: "%Y-%m", date: "$createdAt" } },
            count: { $sum: 1 },
          },
        },
        { $sort: { _id: 1 } },
        { $project: { _id: 0, month: "$_id", count: 1 } },
      ])
      .toArray(),
    ordersCol
      .aggregate([
        {
          $group: {
            _id: { $dateToString: { format: "%Y-%m", date: "$createdAt" } },
            orders: { $sum: 1 },
            revenue: {
              $sum: { $cond: [{ $eq: ["$paymentStatus", "paid"] }, "$amount", 0] },
            },
          },
        },
        { $sort: { _id: 1 } },
        { $project: { _id: 0, month: "$_id", orders: 1, revenue: 1 } },
      ])
      .toArray(),
    listingsCol
      .aggregate([
        { $match: { status: { $ne: "removed" } } },
        { $group: { _id: "$categoryId", listingCount: { $sum: 1 } } },
        { $sort: { listingCount: -1 } },
        { $limit: 8 },
        {
          $lookup: {
            from: COLLECTIONS.CATEGORIES,
            localField: "_id",
            foreignField: "_id",
            as: "category",
          },
        },
        { $unwind: { path: "$category", preserveNullAndEmptyArrays: true } },
        {
          $project: {
            _id: 0,
            categoryId: "$_id",
            name: { $ifNull: ["$category.name", "Uncategorized"] },
            listingCount: 1,
          },
        },
      ])
      .toArray(),
    appsCol
      .aggregate([
        { $group: { _id: "$status", count: { $sum: 1 } } },
        { $project: { _id: 0, status: "$_id", count: 1 } },
      ])
      .toArray(),
  ]);

  const usersSummary = userCounts[0] || {
    totalUsers: 0,
    totalBuyers: 0,
    totalSellers: 0,
    pendingSellers: 0,
    approvedSellers: 0,
  };
  const orderSummary = orderTotals[0] || { totalOrders: 0, totalRevenue: 0 };
  const totalListings = listingStatusDist.reduce((sum, item) => sum + item.count, 0);
  const pendingSellerApplications =
    applicationTrends.find((t) => t.status === "pending")?.count || 0;

  return {
    ...usersSummary,
    totalListings,
    listingStatusDistribution: listingStatusDist,
    totalOrders: orderSummary.totalOrders,
    totalRevenue: orderSummary.totalRevenue,
    monthlyListingTrends,
    monthlyOrderTrends,
    popularCategories,
    pendingSellerApplications,
    sellerApplicationTrends: applicationTrends,
  };
}
