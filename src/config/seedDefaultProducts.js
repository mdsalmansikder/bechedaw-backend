import { ObjectId } from "mongodb";
import { COLLECTIONS } from "./db.js";
import { escapeRegex } from "../utils/sanitize.js";

const TARGET_SELLER_ID = "6b2d493623da28b89e6c7ffb";
const TARGET_SELLER_EMAIL = "mdsalmansikdersikder0@gmail.com";

export const DEFAULT_SEED_PRODUCTS = [
  {
    title: "Premium Cotton Casual Shirt",
    categoryName: "Fashion & Apparel",
    description:
      "Tailored slim-regular casual shirt crafted from breathable 100% combed cotton. Designed for all-day comfort in warm weather with reinforced collar stitching and color-fast finish.",
    specifications:
      "Fabric: 100% Combed Cotton | Fit: Regular Slim | Sizes: M, L, XL | Care: Machine wash cold",
    deliveryInfo: "2-3 business days inside Dhaka, 3-5 business days nationwide.",
    price: 1250,
    discountPrice: 990,
    quantity: 10,
    condition: "new",
    location: "Dhaka",
    isFeatured: true,
    images: [
      "https://thumb.wikimedia.org/wikipedia/commons/thumb/7/7b/Shirt%2C_dress_%28AM_1967.118-1%29.jpg/960px-Shirt%2C_dress_%28AM_1967.118-1%29.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=thumbnail",
    ],
  },
  {
    title: "Premium Men's Panjabi",
    categoryName: "Fashion & Apparel",
    description:
      "Classic men's embroidered cotton-blend Panjabi featuring refined placket detailing and breathable weave—ideal for festive gatherings, Friday prayers, and formal cultural events.",
    specifications:
      "Fabric: Mercerized Cotton Blend | Closure: Contrast Button Placket | Sizes: M, L, XL, XXL",
    deliveryInfo: "2-3 business days inside Dhaka, 3-5 business days nationwide.",
    price: 1800,
    discountPrice: 1490,
    quantity: 8,
    condition: "new",
    location: "Dhaka",
    isFeatured: true,
    images: [
      "https://thumb.wikimedia.org/wikipedia/commons/thumb/3/31/Kurta_traditional_front_sandalwood_buttons.jpg/960px-Kurta_traditional_front_sandalwood_buttons.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=thumbnail",
    ],
  },
  {
    title: "Wireless Bluetooth Headphones",
    categoryName: "Electronics",
    description:
      "Over-ear wireless Bluetooth headphones engineered with 40mm dynamic drivers, cushioned memory-foam earcups, crisp built-in microphone, and up to 30 hours of battery playback.",
    specifications:
      "Connectivity: Bluetooth 5.3 + 3.5mm AUX | Battery: Up to 30 hours | Charging: USB-C Fast Charge",
    deliveryInfo: "Same-day dispatch inside Dhaka, 2-4 business days across Bangladesh.",
    price: 2200,
    discountPrice: 1850,
    quantity: 7,
    condition: "new",
    location: "Dhaka",
    isFeatured: true,
    images: [
      "https://thumb.wikimedia.org/wikipedia/commons/thumb/4/40/Headphones_1.jpg/960px-Headphones_1.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=thumbnail",
    ],
  },
  {
    title: "Smart LED Desk Lamp",
    categoryName: "Home & Living",
    description:
      "Minimalist adjustable LED desk lamp with flicker-free eye-care illumination, touch dimming brightness levels, and flexible gooseneck positioning for study or workspace setups.",
    specifications:
      "Light Source: Eye-Care LED | Dimming: 3 Brightness Modes | Power: USB Powered | Material: Aluminum Alloy",
    deliveryInfo: "2-3 business days inside Dhaka, 3-5 business days nationwide.",
    price: 1500,
    discountPrice: 1250,
    quantity: 6,
    condition: "new",
    location: "Dhaka",
    isFeatured: true,
    images: [
      "https://upload.wikimedia.org/wikipedia/commons/1/1f/Desktop-lamp-1_hg.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=original",
    ],
  },
  {
    title: "Premium Casual Sneakers",
    categoryName: "Fashion & Apparel",
    description:
      "Lightweight everyday casual sneakers featuring a breathable upper, shock-absorbing cushioned midsole, and high-traction rubber outsole built for urban commuting.",
    specifications:
      "Upper: Breathable Textile & Synthetic | Sole: Non-Slip Rubber | Sizes: EU 40, 41, 42, 43",
    deliveryInfo: "2-3 business days inside Dhaka, 3-5 business days nationwide.",
    price: 2500,
    discountPrice: 2150,
    quantity: 5,
    condition: "new",
    location: "Dhaka",
    isFeatured: false,
    images: [
      "https://thumb.wikimedia.org/wikipedia/commons/thumb/a/a2/Skechers_Energy_2_-_Cruise_Control.jpg/960px-Skechers_Energy_2_-_Cruise_Control.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=thumbnail",
    ],
  },
];

/**
 * Idempotently ensure a baseline catalog of approved products exists in MongoDB
 * for guest browsing without creating duplicates across restarts.
 */
export async function ensureDefaultProducts(db) {
  if (!db) return { insertedCount: 0, skipped: true };

  const usersCol = db.collection(COLLECTIONS.USERS);
  const categoriesCol = db.collection(COLLECTIONS.CATEGORIES);
  const listingsCol = db.collection(COLLECTIONS.LISTINGS);

  const activeCategories = await categoriesCol
    .find({ isActive: { $ne: false } })
    .toArray();

  if (activeCategories.length === 0) {
    return { insertedCount: 0, skipped: true, reason: "no_active_categories" };
  }

  let seller = null;
  if (ObjectId.isValid(TARGET_SELLER_ID)) {
    seller = await usersCol.findOne({
      _id: new ObjectId(TARGET_SELLER_ID),
      role: "seller",
      sellerStatus: "approved",
      isBanned: { $ne: true },
    });
  }
  if (!seller) {
    seller = await usersCol.findOne({
      email: TARGET_SELLER_EMAIL,
      role: "seller",
      sellerStatus: "approved",
      isBanned: { $ne: true },
    });
  }
  if (!seller) {
    seller = await usersCol.findOne({
      role: "seller",
      sellerStatus: "approved",
      isBanned: { $ne: true },
    });
  }

  if (!seller) {
    return { insertedCount: 0, skipped: true, reason: "no_approved_seller" };
  }

  const categoryByName = new Map(
    activeCategories.map((cat) => [String(cat.name || "").trim().toLowerCase(), cat])
  );

  let insertedCount = 0;
  for (const item of DEFAULT_SEED_PRODUCTS) {
    const existing = await listingsCol.findOne(
      { title: new RegExp(`^${escapeRegex(item.title)}$`, "i") },
      { projection: { _id: 1 } }
    );
    if (existing) continue;

    const category =
      categoryByName.get(item.categoryName.toLowerCase()) || activeCategories[0];

    const now = new Date();
    await listingsCol.insertOne({
      title: item.title,
      description: item.description,
      images: item.images,
      price: item.price,
      discountPrice: item.discountPrice,
      quantity: item.quantity,
      deliveryInfo: item.deliveryInfo,
      specifications: item.specifications,
      categoryId: category._id,
      condition: item.condition,
      location: item.location,
      sellerId: seller._id,
      status: "approved",
      isFeatured: Boolean(item.isFeatured),
      views: 0,
      rejectionReason: "",
      isSeedDefault: true,
      createdAt: now,
      updatedAt: now,
    });
    insertedCount += 1;
  }

  return {
    insertedCount,
    sellerId: String(seller._id),
    skipped: insertedCount === 0,
  };
}
