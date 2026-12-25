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
                      { $in: ["$status", ["confirmed", "processing", "ready_for_shipment"]] },
                      {
                        $or: [
                          { $eq: ["$paymentStatus", "paid"] },
                          { $eq: ["$paymentMethod", "cod"] },
                        ],
                      },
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
  const categoriesCol = getCollection(COLLECTIONS.CATEGORIES);

  const [
    userCounts,
    listingStatusDist,
    orderTotals,
    monthlyListingTrends,
    monthlyOrderTrends,
    popularCategories,
    applicationTrends,
    monthlyAppTrends,
    totalCategories,
    activeCategories,
    recentOrders,
    recentApps,
    recentListings,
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
            rejectedSellers: {
              $sum: {
                $cond: [
                  { $and: [{ $eq: ["$role", "seller"] }, { $eq: ["$sellerStatus", "rejected"] }] },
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
            pendingOrders: {
              $sum: {
                $cond: [
                  {
                    $in: [
                      "$status",
                      ["pending", "confirmed", "processing", "ready_for_shipment", "shipped", "out_for_delivery"],
                    ],
                  },
                  1,
                  0,
                ],
              },
            },
            completedOrders: {
              $sum: { $cond: [{ $eq: ["$status", "delivered"] }, 1, 0] },
            },
            paidOrders: {
              $sum: { $cond: [{ $eq: ["$paymentStatus", "paid"] }, 1, 0] },
            },
            codOrders: {
              $sum: { $cond: [{ $eq: ["$paymentMethod", "cod"] }, 1, 0] },
            },
            cancelledOrders: {
              $sum: { $cond: [{ $eq: ["$status", "cancelled"] }, 1, 0] },
            },
            refundedOrders: {
              $sum: { $cond: [{ $eq: ["$status", "refunded"] }, 1, 0] },
            },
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
    appsCol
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
    categoriesCol.countDocuments({}),
    categoriesCol.countDocuments({ isActive: true }),
    ordersCol.find({}, { projection: { _id: 1, status: 1, amount: 1, createdAt: 1 } }).sort({ createdAt: -1 }).limit(4).toArray(),
    appsCol.find({}, { projection: { _id: 1, businessName: 1, status: 1, createdAt: 1 } }).sort({ createdAt: -1 }).limit(4).toArray(),
    listingsCol.find({}, { projection: { _id: 1, title: 1, status: 1, createdAt: 1 } }).sort({ createdAt: -1 }).limit(4).toArray(),
  ]);

  const usersSummary = userCounts[0] || {
    totalUsers: 0,
    totalBuyers: 0,
    totalSellers: 0,
    pendingSellers: 0,
    approvedSellers: 0,
    rejectedSellers: 0,
  };
  const orderSummary = orderTotals[0] || {
    totalOrders: 0,
    pendingOrders: 0,
    completedOrders: 0,
    paidOrders: 0,
    codOrders: 0,
    cancelledOrders: 0,
    refundedOrders: 0,
    totalRevenue: 0,
  };

  const countByStatus = (arr, status) => arr.find((x) => x.status === status)?.count || 0;
  const totalListings = listingStatusDist.reduce((sum, item) => sum + item.count, 0);
  const pendingListings = countByStatus(listingStatusDist, "pending");
  const approvedListings = countByStatus(listingStatusDist, "approved") + countByStatus(listingStatusDist, "active");
  const rejectedListings = countByStatus(listingStatusDist, "rejected");

  const pendingSellerApplications = countByStatus(applicationTrends, "pending");
  const approvedSellerApplications = countByStatus(applicationTrends, "approved");
  const rejectedSellerApplications = countByStatus(applicationTrends, "rejected");

  const recentActivities = [
    ...recentOrders.map((o) => ({
      id: String(o._id),
      type: "order",
      title: `Order #${String(o._id).slice(-6)} (${o.status})`,
      detail: `Amount: ${o.amount} BDT`,
      status: o.status,
      createdAt: o.createdAt,
    })),
    ...recentApps.map((a) => ({
      id: String(a._id),
      type: "seller_application",
      title: `Seller App: ${a.businessName}`,
      detail: `Status: ${a.status}`,
      status: a.status,
      createdAt: a.createdAt,
    })),
    ...recentListings.map((l) => ({
      id: String(l._id),
      type: "listing",
      title: `Listing: ${l.title}`,
      detail: `Status: ${l.status}`,
      status: l.status,
      createdAt: l.createdAt,
    })),
  ]
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
    .slice(0, 8);

  return {
    // Nested structure consumed by AdminOverviewPage
    users: usersSummary,
    listings: {
      totalListings,
      pendingListings,
      approvedListings,
      rejectedListings,
      statusDistribution: listingStatusDist,
      monthlyTrends: monthlyListingTrends,
    },
    orders: {
      totalOrders: orderSummary.totalOrders,
      pendingOrders: orderSummary.pendingOrders,
      completedOrders: orderSummary.completedOrders,
      paidOrders: orderSummary.paidOrders,
      codOrders: orderSummary.codOrders,
      cancelledOrders: orderSummary.cancelledOrders,
      refundedOrders: orderSummary.refundedOrders,
      totalRevenue: orderSummary.totalRevenue,
      monthlyTrends: monthlyOrderTrends,
    },
    categories: {
      totalCategories,
      activeCategories,
    },
    sellerApplications: {
      pendingCount: pendingSellerApplications,
      approvedCount: approvedSellerApplications,
      rejectedCount: rejectedSellerApplications,
      statusCounts: applicationTrends,
      monthlyTrends: monthlyAppTrends,
    },
    popularCategories,
    recentActivities,
    // Flat compatibility fields
    ...usersSummary,
    totalListings,
    listingStatusDistribution: listingStatusDist,
    totalOrders: orderSummary.totalOrders,
    totalRevenue: orderSummary.totalRevenue,
    monthlyListingTrends,
    monthlyOrderTrends,
    pendingSellerApplications,
    sellerApplicationTrends: applicationTrends,
  };
}
