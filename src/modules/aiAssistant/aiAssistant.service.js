import { env } from "../../config/env.js";
import { COLLECTIONS, getCollection } from "../../config/db.js";
import { ApiError } from "../../utils/ApiError.js";
import { escapeRegex } from "../../utils/sanitize.js";
import { PUBLIC_LISTING_STATUSES } from "../listings/listings.service.js";

let customGeminiCaller = null;

export function setAiClientForTesting(fn) {
  customGeminiCaller = fn;
}

function extractSearchHints(message) {
  const lower = message.toLowerCase();
  const maxPriceMatch = lower.match(/(?:under|below|less than|max|<)\s*(\d[\d,]*)/i);
  const maxPrice = maxPriceMatch ? Number(maxPriceMatch[1].replace(/,/g, "")) : null;

  const stopWords = new Set([
    "i", "need", "want", "looking", "for", "a", "an", "the", "in", "under", "below",
    "bdt", "tk", "price", "buy", "sell", "used", "new", "good", "cheap", "please", "find", "me",
  ]);

  const keywords = lower
    .replace(/[^a-z0-9\s-]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !stopWords.has(w) && !/^\d+$/.test(w));

  return { maxPrice, keywords };
}

async function fetchSafeMarketplaceContext(message) {
  const listingsCol = getCollection(COLLECTIONS.LISTINGS);
  const categoriesCol = getCollection(COLLECTIONS.CATEGORIES);
  const { maxPrice, keywords } = extractSearchHints(message);

  const filter = { status: { $in: PUBLIC_LISTING_STATUSES } };
  if (maxPrice && !Number.isNaN(maxPrice) && maxPrice > 0) {
    filter.price = { $lte: maxPrice };
  }
  if (keywords.length > 0) {
    const orClauses = keywords.slice(0, 5).flatMap((kw) => {
      const regex = new RegExp(escapeRegex(kw), "i");
      return [{ title: regex }, { description: regex }, { location: regex }];
    });
    filter.$or = orClauses;
  }

  let matchedListings = await listingsCol
    .aggregate([
      { $match: filter },
      { $sort: { isFeatured: -1, views: -1, createdAt: -1 } },
      { $limit: 8 },
      {
        $lookup: {
          from: COLLECTIONS.CATEGORIES,
          localField: "categoryId",
          foreignField: "_id",
          as: "category",
          pipeline: [{ $project: { name: 1 } }],
        },
      },
      { $unwind: { path: "$category", preserveNullAndEmptyArrays: true } },
      {
        $project: {
          _id: 1,
          title: 1,
          price: 1,
          condition: 1,
          location: 1,
          isFeatured: 1,
          views: 1,
          categoryName: "$category.name",
        },
      },
    ])
    .toArray();

  // Fallback to top approved listings if keyword match returned empty
  if (matchedListings.length === 0) {
    matchedListings = await listingsCol
      .aggregate([
        { $match: { status: { $in: PUBLIC_LISTING_STATUSES } } },
        { $sort: { isFeatured: -1, views: -1, createdAt: -1 } },
        { $limit: 5 },
        {
          $lookup: {
            from: COLLECTIONS.CATEGORIES,
            localField: "categoryId",
            foreignField: "_id",
            as: "category",
            pipeline: [{ $project: { name: 1 } }],
          },
        },
        { $unwind: { path: "$category", preserveNullAndEmptyArrays: true } },
        {
          $project: {
            _id: 1,
            title: 1,
            price: 1,
            condition: 1,
            location: 1,
            isFeatured: 1,
            views: 1,
            categoryName: "$category.name",
          },
        },
      ])
      .toArray();
  }

  const categories = await categoriesCol
    .find({ isActive: true }, { projection: { _id: 1, name: 1 } })
    .limit(20)
    .toArray();

  return { matchedListings, categories };
}

async function callGeminiApi(promptText) {
  if (customGeminiCaller) {
    return customGeminiCaller(promptText);
  }
  if (!env.geminiApiKey) {
    throw new ApiError(503, "Gemini AI service is not configured");
  }

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    env.geminiModel
  )}:generateContent?key=${encodeURIComponent(env.geminiApiKey)}`;

  let response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: AbortSignal.timeout(15000),
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: promptText }] }],
        generationConfig: {
          temperature: 0.3,
          maxOutputTokens: 512,
        },
      }),
    });
  } catch (err) {
    if (err?.name === "TimeoutError" || err?.name === "AbortError") {
      throw new ApiError(504, "AI service request timed out. Please try again.");
    }
    throw new ApiError(502, "Unable to reach the AI service");
  }

  if (response.status === 429) {
    throw new ApiError(429, "AI Assistant is temporarily rate-limited. Please try again shortly.");
  }
  if (!response.ok) {
    throw new ApiError(502, "Failed to get a response from the AI service");
  }

  const data = await response.json();
  const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) {
    throw new ApiError(502, "AI service returned an empty response");
  }
  return text;
}

export async function chatWithAssistant(body) {
  const { message } = body;
  if (!message || typeof message !== "string" || message.trim().length < 2 || message.trim().length > 1000) {
    throw new ApiError(400, "message must be between 2 and 1000 characters");
  }

  const { matchedListings, categories } = await fetchSafeMarketplaceContext(message.trim());

  const systemContext = [
    "You are Bechedaw Assistant, the helpful shopping assistant for Bechedaw.com (a community buy & sell marketplace for pre-owned goods).",
    "STRICT RULES:",
    "1. Only recommend listings from the REAL_LISTINGS JSON below. Never invent listing IDs, product names, prices, or availability.",
    "2. If no listing matches the user's criteria, honestly state that no exact match was found and suggest browsing available categories.",
    "3. You may explain listing conditions (new, like-new, used, refurbished), Stripe checkout, seller verification (admin approval required), and reviews (only on delivered orders).",
    `ACTIVE_CATEGORIES: ${JSON.stringify(categories)}`,
    `REAL_LISTINGS: ${JSON.stringify(matchedListings)}`,
    `USER_MESSAGE: ${message.trim()}`,
  ].join("\n\n");

  const reply = await callGeminiApi(systemContext);

  return {
    reply,
    recommendedListings: matchedListings,
  };
}
