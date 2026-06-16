import stripe from "@/infra/payment/stripe";
import AppError from "@/shared/errors/AppError";
import prisma from "@/infra/database/database.config";
for (const item of cart.cartItems) {
  const variant = await prisma.productVariant.findUnique({ ... }); // 每个商品查一次
}import {
  calculateShippingFee,
  formatShippingLabel,
} from "@/shared/utils/shipping";

const PLACEHOLDER_IMAGE = "https://via.placeholder.com/150";

function safeImage(images: string[] = []): string {
  return images?.[0] || PLACEHOLDER_IMAGE;
}

function validImage(url: string): string {
  return url.length <= 2048 ? url : PLACEHOLDER_IMAGE;
}

export class CheckoutService {
  constructor() {}

  async createStripeSession(cart: any, userId: string) {
    // Validate stock for all cart items (single batch query, not N+1)
    const variantIds = cart.cartItems.map((item: any) => item.variantId);
    const variants = await prisma.productVariant.findMany({
      where: { id: { in: variantIds } },
      select: { id: true, sku: true, stock: true },
    });
    const variantMap = new Map(variants.map((v) => [v.id, v]));

    for (const item of cart.cartItems) {
      const variant = variantMap.get(item.variantId);
      if (!variant) {
        throw new AppError(404, `Variant not found: ${item.variantId}`);
      }
      if (variant.stock < item.quantity) {
        throw new AppError(
          400,
          `Insufficient stock for variant ${variant.sku}: only ${variant.stock} available`
        );
      }
    }

    const subtotal = cart.cartItems.reduce(
      (sum: number, item: any) => sum + item.variant.price * item.quantity,
      0
    );

    const shippingFee = calculateShippingFee(subtotal);

    const lineItems = cart.cartItems.map((item: any) => {
      const imageUrl = validImage(safeImage(item.variant.product.images));

      return {
        price_data: {
          currency: "usd",
          product_data: {
            name: `${item.variant.product.name} (${item.variant.sku})`,
            images: [imageUrl],
            metadata: { variantId: item.variantId },
          },
          unit_amount: Math.round(item.variant.price * 100),
        },
        quantity: item.quantity,
      };
    });

    if (shippingFee > 0) {
      lineItems.push({
        price_data: {
          currency: "usd",
          product_data: {
            name: formatShippingLabel(),
            metadata: { type: "shipping" },
          },
          unit_amount: Math.round(shippingFee * 100),
        },
        quantity: 1,
      });
    }

    const isProduction = process.env.NODE_ENV === "production";

    const clientUrl = isProduction
      ? process.env.CLIENT_URL_PROD
      : process.env.CLIENT_URL_DEV;

    const session = await stripe.checkout.sessions.create({
      payment_method_types: ["card"],
      line_items: lineItems,
      billing_address_collection: "required",
      shipping_address_collection: {
        allowed_countries: ["US", "CA", "MX", "EG"],
      },
      mode: "payment",
      success_url: `${clientUrl}/orders`,
      cancel_url: `${clientUrl}/cancel`,
      metadata: { userId, cartId: cart.id },
    });

    return session;
  }
}
