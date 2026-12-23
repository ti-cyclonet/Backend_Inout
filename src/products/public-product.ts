/**
 * Lo único de un producto que sale por las rutas públicas de la tienda en
 * línea (sin sesión). Es una lista de lo permitido: un campo nuevo de Product
 * no se publica hasta agregarlo aquí. Nunca van costos, márgenes, topes de
 * inventario ni proveedores.
 */
export const PUBLIC_PRODUCT_FIELDS = [
  'strId', 'strTenantId', 'strName', 'strBrand', 'strDescription', 'fltPrice',
  'ingQuantity', 'ingReservedStock', 'strMeasurementUnit', 'strLocation', 'strStatus',
  'intCategoryId', 'strVideoUrl', 'blnMadeToOrder', 'intProductionLeadHours', 'intProductionLeadMinutes',
  'strVariantGroupId', 'strVariantLabel', 'jsonChoiceGroups',
] as const;

type PublicField = (typeof PUBLIC_PRODUCT_FIELDS)[number];

interface PublicExtras {
  category?: { id: number; name: string } | null;
  collection?: { id: string; name: string } | null;
}

export function toPublicProduct<T extends Record<PublicField, any> & PublicExtras>(product: T): Pick<T, PublicField> & PublicExtras {
  const out: any = {};
  for (const field of PUBLIC_PRODUCT_FIELDS) out[field] = product[field];
  // La categoría trae su propio margen: solo el nombre, que agrupa el menú
  if (product.category) out.category = { id: product.category.id, name: product.category.name };
  out.collection = product.collection ? { id: product.collection.id, name: product.collection.name } : null;
  return out;
}
