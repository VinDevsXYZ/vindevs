/* Configs */
import Colours from "./Colours";
import Configuration from "@/Configuration";

/* Dependencies */
import axios from "axios";
import cache from "node-cache";

/* Global Variables */
export const shopifyURL = Configuration.thirdParty.shopify.baseUrl;
export const productsURL = `${shopifyURL}/collections/all-products`;
export const apiURL = `${shopifyURL}/products.json?limit=250`;
export const productRatelimit = new cache({ stdTTL: 7200 }); // 2 Hours
export const maxProductsPerPage = 10;

/**
 * Fetch products from the Shopify store.
 * @returns {Promise<ShopifyAPIProduct[]>} An object of all Shopify Products.
 */
export const fetchProducts = async (): Promise<ShopifyAPIProduct[]> => {
    const cachedProducts = productRatelimit.get("cache");
    if (cachedProducts) {
        return cachedProducts as Array<ShopifyAPIProduct>;
    }

    try {
        const apiResponse = await axios.get(apiURL);
        if (apiResponse.status !== 200) {
            throw new Error("API didn't respond OK.");
        }

        const productData = apiResponse.data as ShopifyAPIProductArray;
        productRatelimit.set("cache", productData.products);

        const cleanProducts = productData.products.map((p) => {
            const htmlClean = clearHTML(p.body_html);
            return {
                ...p,
                body_html: htmlClean,
                price: p.variants[0].price,
            };
        });

        return cleanProducts;
    } catch (e) {
        console.error("Failed to fetch Shopify products: ", e);
        return [];
    }
};

/**
 * Removes all HTML from a string, making it clean.
 * @param {string} text The text to remove HTML from.
 * @returns {string} The text clean from HTML.
 */
export const clearHTML = (text: string): string => {
    const cleanText = text
        .replace(/<[^>]*>/g, "") // Remove HTML tags
        .replace(/&nbsp;/g, " ") // Replace &nbsp; with space
        .replace(/&amp;/g, "&") // Replace &amp; with &
        .replace(/&lt;/g, "<") // Replace &lt; with <
        .replace(/&gt;/g, ">") // Replace &gt; with >
        .substring(0, 1024); // Limit to 1024 characters

    return cleanText;
};

/* Type Exports */
export type ShopifyAPIProductArray = {
    products: ShopifyAPIProduct[];
};
export type ShopifyAPIProduct = {
    id: number;
    title: string;
    handle: string;
    body_html: string;

    price: string;

    published_at: string;
    created_at: string;
    updated_at: string;

    vendor: string;
    product_type: string;

    variants: ShopifyAPIVariant[];
    images: ShopifyAPIImages[];

    tags: string[];
};
export type ShopifyAPIVariant = {
    id: number;
    price: string;
};
export type ShopifyAPIImages = {
    id: number;
    position: number;
    src: string;

    created_at: string;
    updated_at: string;

    width: number;
    height: number;
};
