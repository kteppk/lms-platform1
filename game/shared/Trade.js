export function stackSale(inventory, catalog, item) {
  const price = catalog[item]?.sellPrice ?? 0;
  const quantity = price > 0 ? inventory[item] ?? 0 : 0;
  return { quantity, gold: quantity * price };
}
