// Type Defintions
import type { Request, Response } from "express";

// Functions
import { fetchProducts } from "@utils/Shopify";

// Export GET Route
export async function GET(req: Request, res: Response) {
    const getProducts = await fetchProducts();
    return res.json({
        products: getProducts,
    });
}
