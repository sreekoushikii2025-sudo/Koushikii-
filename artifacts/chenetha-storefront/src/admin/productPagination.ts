export const ADMIN_PRODUCTS_PAGE_SIZE = 10;

export function paginateProducts<T>(
  products: T[],
  requestedPage: number,
  requestedPageSize = ADMIN_PRODUCTS_PAGE_SIZE,
) {
  const pageSize = Math.max(1, Math.floor(requestedPageSize));
  const pageCount = Math.max(1, Math.ceil(products.length / pageSize));
  const page = Math.min(Math.max(1, Math.floor(requestedPage) || 1), pageCount);
  const startIndex = (page - 1) * pageSize;

  return {
    page,
    pageCount,
    items: products.slice(startIndex, startIndex + pageSize),
    firstItem: products.length ? startIndex + 1 : 0,
    lastItem: Math.min(startIndex + pageSize, products.length),
  };
}
