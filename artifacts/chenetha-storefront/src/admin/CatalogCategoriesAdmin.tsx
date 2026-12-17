import { useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  getGetAdminCatalogCategoriesQueryKey,
  getGetCatalogCategoriesQueryKey,
  useCreateCatalogCategory,
  useDeleteCatalogCategory,
  useGetAdminCatalogCategories,
  useGetShopifyAdminProducts,
  useImportCatalogCategories,
  useRequestSiteContentUpload,
  useUpdateCatalogCategory,
  type CatalogCategory,
  type CatalogCategoryInput,
} from "@workspace/api-client-react";
import { Check, ChevronDown, CircleAlert, FolderTree, ImagePlus, LoaderCircle, Plus, RefreshCw, Search, Trash2, Upload } from "lucide-react";
import { AdminLayout } from "./Admin";
import { parseClassificationValues } from "../storefront/shopifyCatalogData";
import "./CatalogCategoriesAdmin.css";

type CategoryDraft = Omit<CatalogCategoryInput, "slug"> & { slug: string };
const blankDraft: CategoryDraft = {
  name: "",
  slug: "",
  categoryType: "Fabric",
  productField: "fabric",
  parentId: null,
  description: null,
  imageUrl: null,
  displayOrder: 0,
  visible: true,
  active: true,
};
const fieldOptions = [
  { value: "fabric", label: "Fabric" },
  { value: "craftTechnique", label: "Weave / Print" },
  { value: "regionalHandloom", label: "Regional Handlooms" },
  { value: "koushikiiEdit", label: "Koushikii’s Edit" },
] as const;

function slugify(value: string) {
  return value.normalize("NFKD").toLowerCase().trim().replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}
function errorMessage(error: unknown) {
  return error instanceof Error ? error.message.replace(/^HTTP \d+ [^:]*:\s*/, "") : "Please try again.";
}
function putUploadedFile(file: File, uploadUrl: string) {
  return new Promise<void>((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("PUT", uploadUrl);
    request.setRequestHeader("Content-Type", file.type);
    request.onload = () => request.status >= 200 && request.status < 300
      ? resolve()
      : reject(new Error(`Upload failed (${request.status}).`));
    request.onerror = () => reject(new Error("Upload interrupted. Please try again."));
    request.send(file);
  });
}
function productFieldValues(product: { fabric: string; regionalHandloom: string; craftTechnique: string; koushikiiEdit: string }, field: CatalogCategory["productField"]) {
  return parseClassificationValues(product[field]);
}
function assignmentCount(category: CatalogCategory, categories: CatalogCategory[], products: Array<{ id: string; fabric: string; regionalHandloom: string; craftTechnique: string; koushikiiEdit: string }>) {
  const descendants = new Set([category.id]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const candidate of categories) {
      if (candidate.parentId && descendants.has(candidate.parentId) && !descendants.has(candidate.id)) {
        descendants.add(candidate.id);
        changed = true;
      }
    }
  }
  const accepted = new Set(categories.filter((entry) => descendants.has(entry.id)).flatMap((entry) => [entry.name, ...entry.legacyValues].map((value) => value.trim().toLowerCase())));
  return products.filter((product) => productFieldValues(product, category.productField).some((value) => accepted.has(value.trim().toLowerCase()))).length;
}
function descendantIds(id: string, categories: CatalogCategory[]) {
  const ids = new Set([id]);
  let changed = true;
  while (changed) {
    changed = false;
    categories.forEach((category) => {
      if (category.parentId && ids.has(category.parentId) && !ids.has(category.id)) {
        ids.add(category.id);
        changed = true;
      }
    });
  }
  return ids;
}

function CategoryEditor({
  categories, initial, preset, onClose, onSaved,
}: {
  categories: CatalogCategory[];
  initial?: CatalogCategory;
  preset?: CatalogCategory;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [draft, setDraft] = useState<CategoryDraft>(() => initial ? {
    name: initial.name,
    slug: initial.slug,
    categoryType: initial.categoryType,
    productField: initial.productField,
    parentId: initial.parentId,
    description: initial.description,
    imageUrl: initial.imageUrl,
    displayOrder: initial.displayOrder,
    visible: initial.visible,
    active: initial.active,
  } : preset ? {
    ...blankDraft,
    name: preset.name,
    slug: preset.slug,
    categoryType: preset.categoryType,
    productField: preset.productField,
    parentId: preset.parentId,
    displayOrder: preset.displayOrder,
  } : blankDraft);
  const [slugEdited, setSlugEdited] = useState(Boolean(initial));
  const [error, setError] = useState("");
  const [uploadingThumbnail, setUploadingThumbnail] = useState(false);
  const [thumbnailPreview, setThumbnailPreview] = useState(initial?.imageUrl ?? preset?.imageUrl ?? null);
  const thumbnailInput = useRef<HTMLInputElement>(null);
  const create = useCreateCatalogCategory();
  const update = useUpdateCatalogCategory();
  const requestUpload = useRequestSiteContentUpload();
  const parentOptions = categories.filter((category) => category.active && category.id !== initial?.id && !descendantIds(initial?.id ?? "", categories).has(category.id));
  const parent = draft.parentId ? categories.find((category) => category.id === draft.parentId) : undefined;
  const busy = create.isPending || update.isPending || requestUpload.isPending || uploadingThumbnail;
  const set = <K extends keyof CategoryDraft>(key: K, value: CategoryDraft[K]) => setDraft((current) => ({ ...current, [key]: value }));
  useEffect(() => () => {
    if (thumbnailPreview?.startsWith("blob:")) URL.revokeObjectURL(thumbnailPreview);
  }, [thumbnailPreview]);
  const uploadThumbnail = async (file?: File) => {
    if (!file) return;
    const acceptedTypes = ["image/jpeg", "image/png", "image/webp"];
    if (!acceptedTypes.includes(file.type) || file.size > 10 * 1024 * 1024) {
      setError("Choose a JPEG, PNG or WebP image up to 10 MB.");
      return;
    }
    setError("");
    setUploadingThumbnail(true);
    try {
      const result = await requestUpload.mutateAsync({
        data: { name: file.name, size: file.size, contentType: file.type as "image/jpeg" | "image/png" | "image/webp" },
      });
      await putUploadedFile(file, result.uploadUrl);
      const preview = URL.createObjectURL(file);
      setThumbnailPreview(preview);
      set("imageUrl", result.assetUrl);
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setUploadingThumbnail(false);
    }
  };
  const removeThumbnail = () => {
    set("imageUrl", null);
    setThumbnailPreview(null);
    if (thumbnailInput.current) thumbnailInput.current.value = "";
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setError("");
    const payload: CatalogCategoryInput = {
      ...draft,
      name: draft.name.trim(),
      slug: (draft.slug.trim() || slugify(draft.name)),
      categoryType: (parent?.categoryType ?? draft.categoryType).trim(),
      productField: parent?.productField ?? draft.productField,
      parentId: draft.parentId,
      description: draft.description?.trim() || null,
      imageUrl: draft.imageUrl?.trim() || null,
      displayOrder: Math.max(0, Number(draft.displayOrder) || 0),
    };
    if (!payload.name || !payload.slug) {
      setError("Enter a category name and a URL-safe slug.");
      return;
    }
    if (payload.imageUrl) {
      const appMediaUrl = /^\/api\/site-content\/media\/[0-9a-f-]{36}$/i.test(payload.imageUrl);
      if (!appMediaUrl) {
        try {
          const url = new URL(payload.imageUrl);
          if (url.protocol !== "https:" || url.username || url.password) throw new Error();
        } catch {
          setError("Use a secure https:// image URL, or upload a category thumbnail.");
          return;
        }
      }
    }
    const options = { onSuccess: onSaved, onError: (reason: Error) => setError(errorMessage(reason)) };
    if (initial) update.mutate({ categoryId: initial.id, data: payload }, options);
    else create.mutate({ data: payload }, options);
  };

  return <div className="category-editor-backdrop" role="presentation" onMouseDown={(event) => { if (!busy && event.target === event.currentTarget) onClose(); }}>
    <section className="category-editor" role="dialog" aria-modal="true" aria-labelledby="category-editor-title">
      <header><div><span className="eyebrow">{initial ? "EDIT HIERARCHY" : "NEW ENTRY"}</span><h2 id="category-editor-title">{initial ? "Edit category" : draft.parentId ? "Add subcategory" : "Add category"}</h2></div><button className="button button-quiet" type="button" onClick={onClose}>Close</button></header>
      <form onSubmit={submit}>
        <label>Category name<input required maxLength={100} value={draft.name} onChange={(event) => { const name = event.target.value; setDraft((current) => ({ ...current, name, ...(!slugEdited ? { slug: slugify(name) } : {}) })); }} placeholder="e.g. Handloom Cotton"/></label>
        <label>Parent category<select value={draft.parentId ?? ""} onChange={(event) => { const parentId = event.target.value || null; const selected = categories.find((category) => category.id === parentId); setDraft((current) => ({ ...current, parentId, ...(selected ? { categoryType: selected.categoryType, productField: selected.productField } : {}) })); }}>
          <option value="">No parent — create a parent category</option>
          {parentOptions.map((category) => <option key={category.id} value={category.id}>{category.categoryType} · {category.name}</option>)}
        </select><small>Choose any active category to create another hierarchy level.</small></label>
        {!draft.parentId && <div className="category-form-grid">
          <label>Category type / group<input required maxLength={100} value={draft.categoryType} onChange={(event) => set("categoryType", event.target.value)} placeholder="e.g. Fabric"/></label>
          <label>Product classification<select value={draft.productField} disabled={Boolean(initial)} onChange={(event) => {
            const productField = event.target.value as CategoryDraft["productField"];
            const selectedField = fieldOptions.find((field) => field.value === productField);
            setDraft((current) => ({ ...current, productField, ...(selectedField ? { categoryType: selectedField.label } : {}) }));
          }}>{fieldOptions.map((field) => <option key={field.value} value={field.value}>{field.label}</option>)}</select><small>{initial ? "Fixed when the category is created to preserve existing Shopify assignments." : "This links categories to the matching Shopify product field."}</small></label>
        </div>}
        <label>URL slug<input required maxLength={120} pattern="[a-z0-9]+(?:-[a-z0-9]+)*" value={draft.slug} onChange={(event) => { setSlugEdited(true); set("slug", slugify(event.target.value)); }} placeholder="handloom-cotton"/></label>
        <label>Description<textarea maxLength={1000} rows={3} value={draft.description ?? ""} onChange={(event) => set("description", event.target.value || null)} placeholder="A short description for shoppers."/></label>
        <div className="category-thumbnail-field">
          <label htmlFor="category-thumbnail-url">Image / thumbnail URL<input id="category-thumbnail-url" type="text" value={draft.imageUrl ?? ""} onChange={(event) => { set("imageUrl", event.target.value || null); setThumbnailPreview(event.target.value || null); }} placeholder="https://… or upload below"/></label>
          {thumbnailPreview ? <img src={thumbnailPreview} alt="Category thumbnail preview" data-testid="img-category-thumbnail-preview"/> : <span className="category-thumbnail-empty" data-testid="text-no-category-thumbnail"><ImagePlus size={20}/>No thumbnail selected</span>}
          <div><input ref={thumbnailInput} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(event) => { const file = event.currentTarget.files?.[0]; event.currentTarget.value = ""; void uploadThumbnail(file); }}/>
            <button type="button" className="button button-quiet" onClick={() => thumbnailInput.current?.click()} disabled={busy}><Upload size={15}/>{uploadingThumbnail ? "Uploading…" : "Upload thumbnail"}</button>
            {thumbnailPreview && <button type="button" className="button button-quiet category-thumbnail-remove" onClick={removeThumbnail} disabled={busy} data-testid="button-remove-category-thumbnail"><Trash2 size={14}/>Remove thumbnail</button>}
            <small>Optional · JPEG, PNG or WebP up to 10 MB. Secure image URLs are also accepted.</small>
            {thumbnailPreview && <small>The thumbnail is removed from this category; the stored file is kept.</small>}
          </div>
        </div>
        <label>Display order<input type="number" min="0" max="10000" value={draft.displayOrder} onChange={(event) => set("displayOrder", Number(event.target.value))}/></label>
        <div className="category-form-toggles">
          <label className="check-line"><input type="checkbox" checked={draft.visible} onChange={(event) => set("visible", event.target.checked)}/><span><b>Visible</b><small>Shown to shoppers when active.</small></span></label>
          <label className="check-line"><input type="checkbox" checked={draft.active} onChange={(event) => set("active", event.target.checked)}/><span><b>Active</b><small>Available for product assignment.</small></span></label>
        </div>
        {error && <p className="category-error" role="alert">{error}</p>}
        <footer><button type="button" className="button button-quiet" onClick={onClose}>Cancel</button><button className="button button-primary" disabled={busy} type="submit">{busy ? <LoaderCircle className="spin" size={16}/> : <Check size={16}/>} {busy ? "Saving…" : "Save category"}</button></footer>
      </form>
    </section>
  </div>;
}

export function CatalogCategoriesAdmin() {
  const queryClient = useQueryClient();
  const categoriesQuery = useGetAdminCatalogCategories();
  const productsQuery = useGetShopifyAdminProducts();
  const importMutation = useImportCatalogCategories();
  const deleteMutation = useDeleteCatalogCategory();
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState("all");
  const [editor, setEditor] = useState<CatalogCategory | "new" | null>(null);
  const [notice, setNotice] = useState("");
  const attemptedImport = useRef(false);
  const categories = categoriesQuery.data?.categories ?? [];
  const products = productsQuery.data?.products ?? [];
  const groups = [...new Set([...fieldOptions.map((field) => field.label), ...categories.map((category) => category.categoryType)])].sort();
  const filtered = useMemo(() => {
    const matching = categories.filter((category) =>
      (typeFilter === "all" || category.categoryType === typeFilter) &&
      `${category.name} ${category.categoryType} ${category.slug}`.toLowerCase().includes(search.toLowerCase()),
    );
    const included = new Set(matching.map((category) => category.id));
    const byId = new Map(categories.map((category) => [category.id, category]));
    for (const match of matching) {
      let parentId = match.parentId;
      while (parentId && !included.has(parentId)) {
        included.add(parentId);
        parentId = byId.get(parentId)?.parentId ?? null;
      }
    }
    return categories.filter((category) => included.has(category.id));
  }, [categories, search, typeFilter]);
  useEffect(() => {
    if (attemptedImport.current || categoriesQuery.isLoading || productsQuery.isLoading || categories.length || productsQuery.isError) return;
    attemptedImport.current = true;
    importMutation.mutate(undefined, {
      onSuccess: (result) => {
        void queryClient.invalidateQueries({ queryKey: getGetAdminCatalogCategoriesQueryKey() });
        void queryClient.invalidateQueries({ queryKey: getGetCatalogCategoriesQueryKey() });
        if (result.imported) setNotice(`Imported ${result.imported} existing Shopify category values. Review their parent groups before publishing new categories.`);
      },
      onError: (error) => setNotice(`Existing categories could not be imported: ${errorMessage(error)}`),
    });
  }, [categories.length, categoriesQuery.isLoading, productsQuery.isLoading, productsQuery.isError]);

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: getGetAdminCatalogCategoriesQueryKey() });
    void queryClient.invalidateQueries({ queryKey: getGetCatalogCategoriesQueryKey() });
  };
  const saveDone = () => {
    setEditor(null);
    setNotice("Category changes saved.");
    refresh();
  };
  const archive = (category: CatalogCategory) => {
    const assigned = assignmentCount(category, categories, products);
    const children = categories.some((candidate) => candidate.parentId === category.id);
    if (assigned || children) {
      setNotice(assigned
        ? `${category.name} is used by ${assigned} product${assigned === 1 ? "" : "s"}. Reassign those products or hide this category.`
        : `${category.name} still has subcategories. Reparent or archive them first.`);
      return;
    }
    if (!window.confirm(`Archive “${category.name}”? It will be removed from customer navigation but kept for historical references.`)) return;
    deleteMutation.mutate({ categoryId: category.id }, {
      onSuccess: () => { setNotice(`${category.name} was archived.`); refresh(); },
      onError: (error) => setNotice(errorMessage(error)),
    });
  };

  const renderChildren = (parentId: string | null, depth = 0): ReactNode => filtered
    .filter((category) => category.parentId === parentId)
    .map((category) => {
      const children = filtered.some((entry) => entry.parentId === category.id);
      const subcategoryCount = categories.filter((entry) => entry.parentId === category.id).length;
      const count = assignmentCount(category, categories, products);
      return <div key={category.id} className="category-tree-node" data-testid={`category-node-${category.id}`} style={{ "--category-depth": depth } as CSSProperties}>
        <details open={depth === 0 || Boolean(search)}>
          <summary><ChevronDown size={15}/><span className="category-node-name">{category.name}</span><span className="category-type-pill">{category.categoryType}</span><span className="category-count">{subcategoryCount} subcategories · {count} products</span><span className={`category-status ${category.active ? "is-active" : "is-inactive"}`}>{category.active ? "Active" : "Inactive"} · {category.visible ? "Visible" : "Hidden"}</span><span className="category-node-actions">
            <button className="text-button" type="button" onClick={(event) => { event.preventDefault(); setEditor(category); }}>Edit</button>
            <button className="text-button" type="button" onClick={(event) => { event.preventDefault(); openNewChild(category); }}>Add child</button>
            <button className="text-button danger-text" type="button" onClick={(event) => { event.preventDefault(); archive(category); }} disabled={deleteMutation.isPending} aria-label={`Archive ${category.name}`}><Trash2 size={14}/></button>
          </span></summary>
          {children && <div className="category-tree-children">{renderChildren(category.id, depth + 1)}</div>}
        </details>
      </div>;
    });

  const openNewChild = (category: CatalogCategory) => setEditor({
    ...category, id: "", parentId: category.id, name: "", slug: "",
    description: null, imageUrl: null, displayOrder: 0, visible: true,
    active: true, legacyValues: [], archivedAt: null,
  } as CatalogCategory);
  const openKoushikiiEditRoot = () => setEditor({
    ...blankDraft,
    id: "",
    name: "Koushikii’s Edit",
    slug: "koushikiis-edit",
    categoryType: "Koushikii’s Edit",
    productField: "koushikiiEdit",
    parentId: null,
    createdAt: "",
    updatedAt: "",
    legacyValues: [],
    archivedAt: null,
  } as CatalogCategory);
  const hasKoushikiiEditRoot = categories.some((category) => category.productField === "koushikiiEdit" && category.parentId === null);

  return <AdminLayout title="Category management" eyebrow="YOUR PRODUCT HIERARCHY" action={<button className="button button-primary" onClick={() => setEditor("new")}><Plus size={16}/> Add category</button>}>
    <div className="category-overview">
      <div><span className="eyebrow">ONE SHARED HIERARCHY</span><p>Manage Fabric, Weave / Print, Regional Handlooms, and Koushikii’s Edit categories. Product assignments are saved on Shopify.</p></div>
      <div className="category-overview-actions">
        {!hasKoushikiiEditRoot && <button className="button button-quiet" onClick={openKoushikiiEditRoot}><Plus size={15}/> Add Koushikii’s Edit</button>}
        <button className="button button-quiet" onClick={() => importMutation.mutate(undefined, { onSuccess: (result) => { setNotice(`Imported ${result.imported} new category values from Shopify.`); refresh(); }, onError: (error) => setNotice(errorMessage(error)) })} disabled={importMutation.isPending}><RefreshCw size={15}/> {importMutation.isPending ? "Importing…" : "Import Shopify values"}</button>
      </div>
    </div>
    {notice && <div className={`category-notice ${/could not|still has|used by/i.test(notice) ? "is-error" : ""}`} role={/could not|still has|used by/i.test(notice) ? "alert" : "status"}><span>{/could not|still has|used by/i.test(notice) ? <CircleAlert size={16}/> : <Check size={16}/>}</span>{notice}<button type="button" onClick={() => setNotice("")} aria-label="Dismiss message">×</button></div>}
    <div className="category-toolbar"><label className="search-field"><Search size={16}/><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search categories" aria-label="Search categories"/></label><select aria-label="Filter by category type" value={typeFilter} onChange={(event) => setTypeFilter(event.target.value)}><option value="all">All types</option>{groups.map((group) => <option key={group}>{group}</option>)}</select><span>{categories.length} categories</span></div>
    {(categoriesQuery.isLoading || productsQuery.isLoading || importMutation.isPending) ? <div className="category-empty" role="status"><LoaderCircle className="spin"/> Loading and importing existing classifications…</div>
      : categoriesQuery.isError ? <div className="category-empty is-error" role="alert">Could not load categories. <button className="text-button" onClick={() => void categoriesQuery.refetch()}>Try again</button></div>
      : !categories.length ? <div className="category-empty"><FolderTree size={24}/><b>No categories found yet</b><p>Existing Shopify product classifications are imported automatically when available. Add a parent category to begin.</p><button className="button button-primary" onClick={() => setEditor("new")}><Plus size={16}/> Add category</button></div>
      : filtered.length ? <div className="category-tree" aria-label="Category hierarchy">{renderChildren(null)}</div>
      : <div className="category-empty">No matching categories. Clear the search or choose another type.</div>}
    {editor && <CategoryEditor categories={categories} initial={editor === "new" || !editor.id ? undefined : editor} preset={editor !== "new" && !editor.id ? editor : undefined} onClose={() => setEditor(null)} onSaved={saveDone}/>}
  </AdminLayout>;
}
