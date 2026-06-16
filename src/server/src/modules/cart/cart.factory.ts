import { CartRepository } from './cart.repository';
import { CartService } from './cart.service';
import { CartController } from './cart.controller';
import { VariantRepository } from '../variant/variant.repository';

export const makeCartController = () => {
  const cartRepository = new CartRepository();
  const variantRepository = new VariantRepository();
  const service = new CartService(cartRepository, variantRepository);
  return new CartController(service);
};