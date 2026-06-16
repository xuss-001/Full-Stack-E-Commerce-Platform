import AppError from "@/shared/errors/AppError";
import { CartRepository } from "./cart.repository";
import { VariantRepository } from "../variant/variant.repository";
import prisma from "@/infra/database/database.config";
import { CART_EVENT } from "@prisma/client";

export class CartService {
  constructor(
    private cartRepository: CartRepository,
    private variantRepository: VariantRepository
  ) {}

  async getOrCreateCart(userId?: string, sessionId?: string) {
    let cart;

    if (userId) {
      cart = await this.cartRepository.getCartByUserId(userId);

      if (!cart) {
        cart = await this.cartRepository.createCart({ userId });
      }
    } else if (sessionId) {
      cart = await this.cartRepository.getCartBySessionId(sessionId);

      if (!cart) {
        cart = await this.cartRepository.createCart({ sessionId });
      }
    } else {
      throw new AppError(400, "User ID or Session ID is required");
    }

    return cart;
  }

  async logCartEvent(
    cartId: string,
    eventType: CART_EVENT,
    userId?: string
  ): Promise<void> {
    await prisma.cartEvent.create({
      data: {
        userId,
        cartId,
        eventType,
      },
    });
  }

  async getAbandonedCartMetrics(
    startDate: Date,
    endDate: Date
  ): Promise<{
    totalAbandonedCarts: number;
    abandonmentRate: number;
    potentialRevenueLost: number;
  }> {
    const cartEvents = await prisma.cartEvent.findMany({
      where: {
        timestamp: {
          gte: startDate,
          lte: endDate,
        },
      },
      include: {
        cart: {
          include: { cartItems: { include: { variant: true } } },
        },
        user: true,
      },
    });

    const cartEventsByCartId = cartEvents.reduce((acc: any, event) => {
      if (!acc[event.cartId]) acc[event.cartId] = [];
      acc[event.cartId].push(event);
      return acc;
    }, {});

    let totalCarts = 0;
    let totalAbandonedCarts = 0;
    let potentialRevenueLost = 0;

    for (const cartId in cartEventsByCartId) {
      const events = cartEventsByCartId[cartId];
      const hasAddToCart = events.some((e: any) => e.eventType === "ADD");
      const hasCheckoutCompleted = events.some(
        (e: any) => e.eventType === "CHECKOUT_COMPLETED"
      );

      const cart = events[0].cart;
      if (!cart || !cart.cartItems || cart.cartItems.length === 0) continue;

      totalCarts++;

      if (hasAddToCart && !hasCheckoutCompleted) {
        const addToCartEvent = events.find((e: any) => e.eventType === "ADD");
        const oneHourLater = new Date(
          addToCartEvent.timestamp.getTime() + 60 * 60 * 1000
        );
        const now = new Date();

        if (now > oneHourLater) {
          totalAbandonedCarts++;
          potentialRevenueLost += cart.cartItems.reduce(
            (sum: number, item: any) =>
              sum + item.quantity * item.variant.price,
            0
          );
        }
      }
    }

    const abandonmentRate =
      totalCarts > 0 ? (totalAbandonedCarts / totalCarts) * 100 : 0;

    return {
      totalAbandonedCarts,
      abandonmentRate,
      potentialRevenueLost,
    };
  }

  async getCartCount(userId?: string, sessionId?: string) {
    const cart = await this.getOrCreateCart(userId, sessionId);
    const count = cart.cartItems.length;

    return count;
  }

  async addToCart(
    variantId: string,
    quantity: number,
    userId?: string,
    sessionId?: string
  ) {
    if (quantity <= 0) {
      throw new AppError(400, "Quantity must be greater than 0");
    }

    const variant = await this.variantRepository.findVariantById(variantId);
    if (!variant) {
      throw new AppError(404, "Variant not found");
    }

    const cart = await this.getOrCreateCart(userId, sessionId);

    const existingItem = await this.cartRepository.findCartItem(
      cart.id,
      variantId
    );

    const totalQuantity = existingItem
      ? existingItem.quantity + quantity
      : quantity;

    if (totalQuantity > variant.stock) {
      const available = existingItem
        ? variant.stock - existingItem.quantity
        : variant.stock;
      throw new AppError(
        400,
        `Insufficient stock: only ${variant.stock} available. You can add ${available} more.`
      );
    }

    if (existingItem) {
      const newQuantity = existingItem.quantity + quantity;

      const updatedItem = await this.cartRepository.updateCartItemQuantity(
        existingItem.id,
        newQuantity
      );

      await this.logCartEvent(cart.id, "ADD", userId);

      return updatedItem;
    }

    const item = await this.cartRepository.addItemToCart({
      cartId: cart.id,
      variantId,
      quantity,
    });

    await this.logCartEvent(cart.id, "ADD", userId);

    return item;
  }

  async updateCartItemQuantity(itemId: string, quantity: number) {
    if (quantity <= 0) {
      throw new AppError(400, "Quantity must be greater than 0");
    }

    const cartItem = await prisma.cartItem.findUnique({
      where: { id: itemId },
      include: { variant: true },
    });

    if (!cartItem) {
      throw new AppError(404, "Cart item not found");
    }

    if (quantity > cartItem.variant.stock) {
      throw new AppError(
        400,
        `Insufficient stock: only ${cartItem.variant.stock} available`
      );
    }

    const result = await this.cartRepository.updateCartItemQuantity(
      itemId,
      quantity
    );

    return result;
  }

  async removeFromCart(itemId: string) {
    const result = await this.cartRepository.removeCartItem(itemId);

    return result;
  }

  async mergeCartsOnLogin(sessionId: string, userId: string | undefined) {
    const sessionCart = await this.cartRepository.getCartBySessionId(sessionId);

    if (!sessionCart) {
      return;
    }

    const userCart = await this.getOrCreateCart(userId);

    for (const sessionItem of sessionCart.cartItems) {
      const existingItem = userCart.cartItems.find(
        (item) => item.variantId === sessionItem.variantId
      );

      const totalQuantity = existingItem
        ? existingItem.quantity + sessionItem.quantity
        : sessionItem.quantity;

      const variant = await this.variantRepository.findVariantById(
        sessionItem.variantId
      );

      if (!variant) {
        throw new AppError(
          404,
          `Variant ${sessionItem.variantId} not found`
        );
      }

      if (totalQuantity > variant.stock) {
        const available = existingItem
          ? variant.stock - existingItem.quantity
          : variant.stock;
        throw new AppError(
          400,
          `Insufficient stock for ${variant.sku}: only ${variant.stock} available. You can add ${available} more.`
        );
      }
    }

    await this.cartRepository.mergeCarts(sessionCart.id, userCart.id);
  }
}
