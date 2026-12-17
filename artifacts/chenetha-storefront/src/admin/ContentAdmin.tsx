import { useEffect, useMemo, useRef, useState, type FormEvent, type PointerEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { CircleAlert, Eye, Film, ImagePlus, MessageSquareQuote, Pencil, Plus, RefreshCw, Trash2, Upload, X } from "lucide-react";
import {
  getGetAdminSiteContentQueryKey, getGetSiteContentQueryKey,
  useCreateSiteContent, useDeleteSiteContent, useGetAdminSiteContent,
  useRequestSiteContentUpload, useUpdateSiteContent, useGetShopifyAdminProducts,
  useGetAdminCatalogCategories,
  type SiteContentInput, type SiteContentItem,
} from "@workspace/api-client-react";
import { AdminLayout } from "./Admin";
import { ContentPreview } from "./ContentPreview";
import { getCategoryRoots } from "../storefront/catalogTaxonomy";
import {
  ORIGINAL_OUR_STORY_POSTER_URL,
  ORIGINAL_OUR_STORY_VIDEO_URL,
  OUR_STORY_VIDEO_CAPTION,
  OUR_STORY_VIDEO_PLACEMENT,
  OUR_STORY_VIDEO_TITLE,
} from "../storefront/ourStoryVideo";
import "./ContentAdmin.css";

type Kind = SiteContentInput["kind"];
type Placement = Exclude<NonNullable<SiteContentInput["placement"]>, null>;
type Draft = SiteContentInput & { placement: Placement | null };
const careFabricOptions = ["Cotton", "Silk", "Cotton-silk", "Wool & other blends"];
const emptyDraft = (kind: Kind = "hero_slide"): Draft => ({
  kind, title: "", eyebrow: null, body: null, imageUrl: null, mobileImageUrl: null,
  imageFit: "cover", desktopImageAspectRatio: "4:3", mobileImageAspectRatio: "5:4", mediaUrl: null,
  altText: null, focalPointX: null, focalPointY: null, ctaLabel: null, ctaUrl: null, linkedProductId: null,
  placement: null, sortOrder: 0, published: false, approved: false,
});
const draftFromItem = (item: SiteContentItem): Draft => ({
  kind: item.kind, title: item.title, eyebrow: item.eyebrow, body: item.body,
  imageUrl: item.imageUrl, mobileImageUrl: item.mobileImageUrl,
  imageFit: item.imageFit, desktopImageAspectRatio: item.desktopImageAspectRatio,
  mobileImageAspectRatio: item.mobileImageAspectRatio, mediaUrl: item.mediaUrl, altText: item.altText,
  focalPointX: item.focalPointX, focalPointY: item.focalPointY,
  ctaLabel: item.ctaLabel, ctaUrl: item.ctaUrl, linkedProductId: item.linkedProductId,
  placement: (item as SiteContentItem & { placement?: Placement | null }).placement || null,
  sortOrder: item.sortOrder, published: item.published, approved: item.approved,
});
const labels: Record<Kind, string> = { hero_slide: "Hero slides", home_image: "Home category content", care_image: "Saree Care images", customer_voice: "Customer voices", video_post: "Video posts" };
const acceptedImage = ["image/jpeg", "image/png", "image/webp"];
const acceptedVideo = ["video/mp4", "video/webm"];
const readable = (error: unknown) => error instanceof Error ? error.message.replace(/^HTTP \d+ [^:]*:\s*/, "") : "Please try again.";

function videoSourceLabel(url: string | null) {
  if (!url) return "No video file selected.";
  if (url === ORIGINAL_OUR_STORY_VIDEO_URL) {
    return `Original site video file: ${url}`;
  }
  if (url.startsWith("/api/site-content/media/")) {
    return `Uploaded through Storefront content and stored as ${url}`;
  }
  return `Video source: ${url}`;
}

function uploadFile(file: File, uploadUrl: string, onProgress: (value: number) => void) {
  return new Promise<void>((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("PUT", uploadUrl);
    request.setRequestHeader("Content-Type", file.type);
    request.upload.onprogress = (event) => { if (event.lengthComputable) onProgress(Math.round(event.loaded / event.total * 100)); };
    request.onload = () => request.status >= 200 && request.status < 300 ? resolve() : reject(new Error(`Upload failed (${request.status}).`));
    request.onerror = () => reject(new Error("Upload interrupted. Please try again."));
    request.send(file);
  });
}

export function ContentEditor({ item, kind, onClose, existingItems = [] }: { item?: SiteContentItem; kind: Kind; onClose: () => void; existingItems?: SiteContentItem[] }) {
  const client = useQueryClient();
  const create = useCreateSiteContent();
  const update = useUpdateSiteContent();
  const requestUpload = useRequestSiteContentUpload();
  const shopify = useGetShopifyAdminProducts();
  const taxonomyQuery = useGetAdminCatalogCategories();
  const managedCategories = taxonomyQuery.data?.categories ?? [];
  const [targetItem, setTargetItem] = useState<SiteContentItem | undefined>(item);
  const [draft, setDraft] = useState<Draft>(item ? draftFromItem(item) : emptyDraft(kind));
  const [error, setError] = useState("");
  const [previewOpen, setPreviewOpen] = useState(false);
  const [progress, setProgress] = useState<{ label: string; value: number } | null>(null);
  const [previews, setPreviews] = useState<{ imageUrl?: string; mobileImageUrl?: string; mediaUrl?: string }>({});
  const localPreviewUrls = useRef<string[]>([]);
  const previewTriggerRef = useRef<HTMLButtonElement>(null);
  const hadPreviewOpen = useRef(false);
  const busy = create.isPending || update.isPending || requestUpload.isPending || !!progress;
  const isOurStoryVideo = kind === "video_post" && draft.placement === OUR_STORY_VIDEO_PLACEMENT;
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft(current => ({ ...current, [key]: value }));
  const homeField = draft.placement === "fabric_tile" ? "fabric"
    : draft.placement === "weave_tile" ? "craftTechnique"
      : draft.placement === "regional_handloom_tile" ? "regionalHandloom" : null;
  const homeImageOptions = homeField
    ? getCategoryRoots(managedCategories, homeField).map(category => category.name)
    : [];
  const availableHomeImageOptions = [...new Set([
    ...homeImageOptions,
    ...existingItems
      .filter(existing => existing.kind === "home_image" && existing.placement === draft.placement)
      .map(existing => existing.title.trim())
      .filter(Boolean),
  ])].sort((a, b) => a.localeCompare(b));
  if (draft.title && !availableHomeImageOptions.includes(draft.title)) availableHomeImageOptions.unshift(draft.title);
  const chooseHomeCategory = (title: string) => {
    const existing = existingItems.find(candidate =>
      candidate.kind === "home_image" &&
      candidate.placement === draft.placement &&
      candidate.title.trim().toLowerCase() === title.trim().toLowerCase(),
    );
    setError("");
    if (existing) {
      setTargetItem(existing);
      setDraft(draftFromItem(existing));
      setPreviews({});
      return;
    }
    if (!item) setTargetItem(undefined);
    setDraft(current => ({ ...current, title }));
  };
  const chooseCareFabric = (title: string) => {
    const existing = existingItems.find(candidate =>
      candidate.kind === "care_image" &&
      candidate.title.trim().toLowerCase() === title.trim().toLowerCase(),
    );
    setError("");
    setPreviews({});
    if (existing) {
      setTargetItem(existing);
      setDraft(draftFromItem(existing));
      return;
    }
    setTargetItem(undefined);
    setDraft(current => ({ ...current, title, placement: null }));
  };
  const chooseVideoPlacement = (value: string) => {
    const placement = value ? value as Placement : null;
    if (placement === OUR_STORY_VIDEO_PLACEMENT) {
      const existing = existingItems.find(candidate =>
        candidate.kind === "video_post" &&
        candidate.placement === OUR_STORY_VIDEO_PLACEMENT &&
        candidate.id !== targetItem?.id,
      );
      if (existing) {
        setTargetItem(existing);
        setDraft(draftFromItem(existing));
        setPreviews({});
        setError("");
        return;
      }
    }
    if (!item) setTargetItem(undefined);
    setError("");
    setDraft(current => ({
      ...current,
      placement,
      ...(placement === OUR_STORY_VIDEO_PLACEMENT ? {
        title: current.title || OUR_STORY_VIDEO_TITLE,
        body: current.body || OUR_STORY_VIDEO_CAPTION,
        mediaUrl: current.mediaUrl || ORIGINAL_OUR_STORY_VIDEO_URL,
        imageUrl: current.imageUrl || ORIGINAL_OUR_STORY_POSTER_URL,
        published: true,
      } : {}),
    }));
  };
  useEffect(() => () => localPreviewUrls.current.forEach(URL.revokeObjectURL), []);
  useEffect(() => {
    if (previewOpen) {
      hadPreviewOpen.current = true;
      return;
    }
    if (hadPreviewOpen.current) {
      previewTriggerRef.current?.focus();
      hadPreviewOpen.current = false;
    }
  }, [previewOpen]);
  const upload = async (file: File, field: "imageUrl" | "mobileImageUrl" | "mediaUrl") => {
    const isVideo = field === "mediaUrl";
    const validTypes = isVideo ? acceptedVideo : acceptedImage;
    const max = isVideo ? 200 * 1024 * 1024 : 10 * 1024 * 1024;
    if (!validTypes.includes(file.type) || file.size > max) {
      setError(isVideo ? "Choose an MP4 or WebM video up to 200 MB." : "Choose a JPEG, PNG or WebP image up to 10 MB.");
      return;
    }
    setError("");
    setProgress({ label: `Preparing ${file.name}`, value: 0 });
    try {
      const signed = await requestUpload.mutateAsync({ data: { name: file.name, size: file.size, contentType: file.type as "image/jpeg" | "image/png" | "image/webp" | "video/mp4" | "video/webm" } });
      setProgress({ label: `Uploading ${file.name}`, value: 0 });
      await uploadFile(file, signed.uploadUrl, value => setProgress({ label: `Uploading ${file.name}`, value }));
      const localPreview = URL.createObjectURL(file);
      localPreviewUrls.current.push(localPreview);
      setPreviews(current => ({ ...current, [field]: localPreview }));
      set(field, signed.assetUrl);
      if (field === "imageUrl" && (kind === "hero_slide" || (kind === "home_image" && draft.placement === "regional_handloom_tile"))) {
        setDraft(current => ({ ...current, focalPointX: null, focalPointY: null }));
      }
      setProgress(null);
    } catch (cause) {
      setProgress(null);
      setError(readable(cause));
    }
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setError("");
    if (kind === "care_image" && !draft.imageUrl) return setError("Upload an image before saving this Saree Care fabric.");
    if (kind === "care_image" && !draft.altText?.trim()) return setError("Add an image description before saving this Saree Care fabric.");
    if ((kind === "hero_slide" || (kind === "home_image" && draft.placement === "regional_handloom_tile")) && !draft.imageUrl) return setError("Upload an image before saving.");
    if (kind === "home_image" && !draft.placement) return setError("Choose a homepage placement for this image.");
    if (kind === "video_post" && !draft.mediaUrl) return setError("Upload an MP4 or WebM video before saving.");
    if (kind === "customer_voice" && draft.published && !draft.approved) return setError("Approve the exact supplied quote before publishing it.");
    if (kind === "customer_voice" && !draft.body?.trim()) return setError("Enter the exact customer-supplied quote.");
    const payload = { ...draft, title: draft.title.trim(), body: draft.body?.trim() || null };
    const options = {
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: getGetAdminSiteContentQueryKey() });
        void client.invalidateQueries({ queryKey: getGetSiteContentQueryKey() });
        onClose();
      },
      onError: (cause: Error) => setError(readable(cause)),
    };
    if (targetItem) update.mutate({ id: targetItem.id, data: payload }, options);
    else create.mutate({ data: payload }, options);
  };
  return <>
   <div className="modal-backdrop content-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget && !busy) onClose(); }}>
    <section className="admin-modal content-editor" role="dialog" aria-modal="true" aria-hidden={previewOpen} aria-labelledby="content-editor-title">
      <header className="modal-head"><div><span className="eyebrow">STOREFRONT CONTENT</span><h2 id="content-editor-title">{targetItem ? "Edit" : "Add"} {labels[kind].replace(/s$/, "").toLowerCase()}</h2></div><button className="icon-button" type="button" disabled={busy} onClick={onClose} aria-label="Close"><X size={18}/></button></header>
      <form className="admin-form" onSubmit={submit}>
          {kind === "home_image" && <label>Homepage row<select required value={draft.placement || ""} onChange={event => {const placement=(event.target.value||null) as Placement|null;if(!item)setTargetItem(undefined);setDraft(current=>({...current,placement,title:""}));}}><option value="">Choose a homepage row</option><option value="fabric_tile">Shop by Fabric</option><option value="weave_tile">Shop by Weave</option><option value="regional_handloom_tile">Shop by Collection</option></select><span className="field-note">Fabric and weave descriptions can be added without an image. Collection tiles still require an image.</span></label>}
          {kind === "video_post" && <label>Video destination<select value={draft.placement || ""} onChange={event => chooseVideoPlacement(event.target.value)} disabled={Boolean(targetItem?.placement === OUR_STORY_VIDEO_PLACEMENT)}><option value="">Videos page</option><option value={OUR_STORY_VIDEO_PLACEMENT}>Our Story page{existingItems.some(existing => existing.kind === "video_post" && existing.placement === OUR_STORY_VIDEO_PLACEMENT && existing.id !== targetItem?.id) ? " · edit current" : ""}</option></select><span className="field-note">Choose Our Story to manage the video shown on the Our Story page.</span></label>}
         {kind === "home_image"
            ? <label>Category<select required value={draft.title} onChange={event => chooseHomeCategory(event.target.value)} disabled={!draft.placement || availableHomeImageOptions.length === 0}><option value="">Choose a category</option>{availableHomeImageOptions.map(value => {const exists=existingItems.some(existing=>existing.kind==="home_image"&&existing.placement===draft.placement&&existing.title.trim().toLowerCase()===value.trim().toLowerCase());return <option key={value} value={value}>{value}{exists?" · edit existing":""}</option>;})}</select><span className="field-note" data-testid="category-options-status">{availableHomeImageOptions.length ? "Categories come from Category Management; existing content can be selected and edited." : taxonomyQuery.isLoading ? "Loading managed categories…" : "No parent categories exist for this row yet. Add one in Category Management."}</span>{draft.placement && availableHomeImageOptions.length === 0 && !taxonomyQuery.isLoading && <button className="text-button" type="button" onClick={() => void taxonomyQuery.refetch()}>Retry loading categories</button>}</label>
            : kind === "care_image"
              ? <label>Fabric<select required value={draft.title} disabled={Boolean(targetItem)} onChange={event => chooseCareFabric(event.target.value)}><option value="">Choose a fabric</option>{careFabricOptions.map(value => {const exists=existingItems.some(existing=>existing.kind==="care_image"&&existing.title.trim().toLowerCase()===value.toLowerCase());return <option key={value} value={value}>{value}{exists?" · edit existing":""}</option>;})}</select><span className="field-note">This image appears beside the selected fabric’s care notes.</span></label>
           : <label>Title<input required maxLength={180} value={draft.title} onChange={event => set("title", event.target.value)} placeholder="A clear working title"/></label>}
        {(kind === "hero_slide" || kind === "video_post") && <label>Eyebrow <span className="label-hint">Optional</span><input maxLength={120} value={draft.eyebrow || ""} onChange={event => set("eyebrow", event.target.value || null)} placeholder="A short introduction"/></label>}
         {kind === "home_image" && (draft.placement === "fabric_tile" || draft.placement === "weave_tile") && <label>Category description <span className="label-hint">Optional</span><textarea data-testid="input-category-description" rows={3} maxLength={500} value={draft.body || ""} onChange={event => set("body", event.target.value || null)} placeholder="e.g. Light, breathable sarees for every day."/><span className="field-note">Shown below this fabric or weave name on the homepage.</span></label>}
         {(kind === "hero_slide" || kind === "video_post") && <label>{kind === "video_post" ? "Caption" : "Supporting copy"}<textarea rows={3} maxLength={3000} value={draft.body || ""} onChange={event => set("body", event.target.value || null)} placeholder="Optional supporting text"/></label>}
        {kind === "customer_voice" && <label>Exact customer-supplied quote<textarea required rows={5} maxLength={3000} value={draft.body || ""} onChange={event => set("body", event.target.value || null)} placeholder="Paste the approved quote exactly as supplied"/></label>}
          {kind !== "video_post" ? <MediaField label="Image" url={previews.imageUrl || draft.imageUrl} required={kind === "hero_slide" || kind === "care_image" || (kind === "home_image" && draft.placement === "regional_handloom_tile")} accept="image/jpeg,image/png,image/webp" onFile={file => void upload(file, "imageUrl")} onUrl={url => { set("imageUrl", url || null); if ((kind === "hero_slide" || (kind === "home_image" && draft.placement === "regional_handloom_tile")) && url !== draft.imageUrl) setDraft(current => ({ ...current, focalPointX: null, focalPointY: null })); if (!url) setPreviews(current => ({ ...current, imageUrl: undefined })); }}/> :
          <><MediaField label="Video file" url={previews.mediaUrl || draft.mediaUrl} required accept="video/mp4,video/webm" video onFile={file => void upload(file, "mediaUrl")} onUrl={url => { set("mediaUrl", url || null); if (!url) setPreviews(current => ({ ...current, mediaUrl: undefined })); }}/><MediaField label="Poster image" url={previews.imageUrl || draft.imageUrl} accept="image/jpeg,image/png,image/webp" onFile={file => void upload(file, "imageUrl")} onUrl={url => { set("imageUrl", url || null); if (!url) setPreviews(current => ({ ...current, imageUrl: undefined })); }}/></>}
          {isOurStoryVideo && <p className="field-note" data-testid="our-story-video-source">{videoSourceLabel(draft.mediaUrl)}</p>}
         {kind === "home_image" && draft.placement === "regional_handloom_tile" && <>
           <MediaField label="Mobile image" url={previews.mobileImageUrl || draft.mobileImageUrl} accept="image/jpeg,image/png,image/webp" onFile={file => void upload(file, "mobileImageUrl")} onUrl={url => { set("mobileImageUrl", url || null); if (!url) setPreviews(current => ({ ...current, mobileImageUrl: undefined })); }}/>
           <CollectionImageSettings
             draft={draft}
             desktopImageUrl={previews.imageUrl || draft.imageUrl}
             mobileImageUrl={previews.mobileImageUrl || draft.mobileImageUrl || previews.imageUrl || draft.imageUrl}
             onChange={(values) => setDraft(current => ({ ...current, ...values }))}
           />
         </>}
        {kind === "hero_slide" && <FocalPointField imageUrl={previews.imageUrl || draft.imageUrl} x={draft.focalPointX} y={draft.focalPointY} onChange={(x, y) => setDraft(current => ({ ...current, focalPointX: x, focalPointY: y }))} onReset={() => setDraft(current => ({ ...current, focalPointX: null, focalPointY: null }))}/>}
         {(kind === "hero_slide" || kind === "home_image" || kind === "care_image") && <label>Image description <span className="label-hint">For accessibility</span><input required={kind === "care_image"} maxLength={500} value={draft.altText || ""} onChange={event => set("altText", event.target.value || null)} placeholder="Describe the image"/></label>}
        {kind === "hero_slide" && <div className="form-row"><label>Button label<input maxLength={80} value={draft.ctaLabel || ""} onChange={event => set("ctaLabel", event.target.value || null)} placeholder="Explore the collection"/></label><label>Button destination<input maxLength={2048} value={draft.ctaUrl || ""} onChange={event => set("ctaUrl", event.target.value || null)} placeholder="/Collections"/></label></div>}
        {kind === "video_post" && <label>Link to a live Shopify product <span className="label-hint">Optional</span><select value={draft.linkedProductId || ""} onChange={event => set("linkedProductId", event.target.value || null)}><option value="">No linked product</option>{(shopify.data?.products || []).filter(product => product.status === "ACTIVE").map(product => <option key={product.id} value={product.id}>{product.title}</option>)}</select></label>}
        {kind === "customer_voice" && <label className="check-line"><input type="checkbox" checked={draft.approved} onChange={event => set("approved", event.target.checked)}/><span><b>Quote approved for publication</b><small>Only publish the exact quote supplied and approved by the customer.</small></span></label>}
         <div className="form-row"><label>Display order<input type="number" min="0" max="10000" value={draft.sortOrder} onChange={event => set("sortOrder", Number(event.target.value))}/></label><label className="check-line content-publish"><input type="checkbox" checked={draft.published} disabled={isOurStoryVideo} onChange={event => set("published", event.target.checked)}/><span><b>Publish</b><small>{isOurStoryVideo ? "This Our Story video stays published; upload a replacement to change it." : "Visible on the public storefront."}</small></span></label></div>
        {progress && <div className="content-upload-progress" role="status"><span>{progress.label}</span><progress max="100" value={progress.value}/><b>{progress.value}%</b></div>}
        {error && <p className="form-error" role="alert">{error}</p>}
        <div className="modal-actions content-editor-actions"><button ref={previewTriggerRef} className="button button-quiet" type="button" disabled={busy} onClick={() => setPreviewOpen(true)}><Eye size={15}/> Preview</button><span className="content-editor-actions-spacer"/><button className="button button-quiet" type="button" disabled={busy} onClick={onClose}>Cancel</button><button className="button button-primary" type="submit" disabled={busy || !draft.title.trim()}>{busy ? "Working…" : targetItem ? "Save changes" : "Save content"}</button></div>
      </form>
    </section>
   </div>
   {previewOpen && <ContentPreview
     draft={draft}
     imageUrl={previews.imageUrl || draft.imageUrl}
     mediaUrl={previews.mediaUrl || draft.mediaUrl}
     product={shopify.data?.products.find(product => product.id === draft.linkedProductId)}
     onClose={() => setPreviewOpen(false)}
   />}
  </>;
}

function FocalPointField({ imageUrl, x, y, onChange, onReset }: { imageUrl: string | null | undefined; x: number | null; y: number | null; onChange: (x: number, y: number) => void; onReset: () => void }) {
  const hasCustomPosition = x !== null && y !== null;
  const previewX = x ?? 50;
  const previewY = y ?? 54;
  const desktopPreviewPosition = hasCustomPosition ? `${previewX}% ${previewY}%` : "50% 54%";
  const mobilePreviewPosition = hasCustomPosition ? `${previewX}% ${previewY}%` : "62% 50%";
  return <fieldset className="hero-focal-field">
    <legend>Image focal point</legend>
    <p className="field-note">Adjust where the image is centered when it is cropped. Existing framing stays unchanged until you move a control.</p>
    <div className="hero-focal-controls">
      <label>Horizontal position <output>{previewX}%</output><input type="range" min="0" max="100" step="1" value={previewX} onChange={event => onChange(Number(event.target.value), previewY)}/></label>
      <label>Vertical position <output>{previewY}%</output><input type="range" min="0" max="100" step="1" value={previewY} onChange={event => onChange(previewX, Number(event.target.value))}/></label>
      {hasCustomPosition && <button className="text-button" type="button" onClick={onReset}>Use current framing</button>}
    </div>
    {imageUrl && <div className="hero-focal-previews" aria-label="Focal point crop previews">
      <div><span>Desktop</span><div className="hero-focal-preview desktop"><img src={imageUrl} alt="" style={{ objectPosition: desktopPreviewPosition }}/></div></div>
      <div><span>Mobile</span><div className="hero-focal-preview mobile"><img src={imageUrl} alt="" style={{ objectPosition: mobilePreviewPosition }}/></div></div>
    </div>}
  </fieldset>;
}

const collectionAspectRatios: Draft["desktopImageAspectRatio"][] = ["16:9", "3:2", "4:3", "5:4", "1:1"];
const asCssRatio = (ratio: string) => ratio.replace(":", " / ");

function CollectionImageSettings({
  draft,
  desktopImageUrl,
  mobileImageUrl,
  onChange,
}: {
  draft: Draft;
  desktopImageUrl?: string | null;
  mobileImageUrl?: string | null;
  onChange: (values: Partial<Pick<Draft, "imageFit" | "desktopImageAspectRatio" | "mobileImageAspectRatio" | "focalPointX" | "focalPointY">>) => void;
}) {
  const activePointer = useRef<number | null>(null);
  const x = draft.focalPointX ?? 50;
  const y = draft.focalPointY ?? 50;
  const horizontal = x === 0 || x === 50 || x === 100 ? String(x) : "custom";
  const vertical = y === 0 || y === 50 || y === 100 ? String(y) : "custom";
  const updateFromPointer = (event: PointerEvent<HTMLDivElement>) => {
    const bounds = event.currentTarget.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return;
    const nextX = Math.round(Math.max(0, Math.min(1, (event.clientX - bounds.left) / bounds.width)) * 100);
    const nextY = Math.round(Math.max(0, Math.min(1, (event.clientY - bounds.top) / bounds.height)) * 100);
    onChange({ focalPointX: nextX, focalPointY: nextY });
  };
  const previewStyle = (ratio: string) => ({ aspectRatio: asCssRatio(ratio) });
  const imageStyle = {
    objectFit: draft.imageFit,
    objectPosition: `${x}% ${y}%`,
  } as const;

  return <fieldset className="collection-image-settings">
    <legend>Collection image display</legend>
    <p className="field-note">Set the crop, shape and fit for the homepage card. Drag the crop preview or use the position selectors.</p>
    <div className="collection-image-controls">
      <label>Horizontal position
        <select aria-label="Horizontal image position" value={horizontal} onChange={event => onChange({ focalPointX: Number(event.target.value) })}>
          {horizontal === "custom" && <option value="custom" disabled>Custom · {x}%</option>}
          <option value="0">Left</option><option value="50">Centre</option><option value="100">Right</option>
        </select>
      </label>
      <label>Vertical position
        <select aria-label="Vertical image position" value={vertical} onChange={event => onChange({ focalPointY: Number(event.target.value) })}>
          {vertical === "custom" && <option value="custom" disabled>Custom · {y}%</option>}
          <option value="0">Top</option><option value="50">Centre</option><option value="100">Bottom</option>
        </select>
      </label>
      <label>Image fit
        <select aria-label="Collection image fit" value={draft.imageFit} onChange={event => onChange({ imageFit: event.target.value as Draft["imageFit"] })}>
          <option value="cover">Cover · fill the frame</option>
          <option value="contain">Contain · show the full image</option>
        </select>
      </label>
      <label>Desktop image shape
        <select aria-label="Desktop image aspect ratio" value={draft.desktopImageAspectRatio} onChange={event => onChange({ desktopImageAspectRatio: event.target.value as Draft["desktopImageAspectRatio"] })}>
          {collectionAspectRatios.map(ratio => <option key={ratio} value={ratio}>{ratio.replace(":", " : ")}</option>)}
        </select>
      </label>
      <label>Mobile image shape
        <select aria-label="Mobile image aspect ratio" value={draft.mobileImageAspectRatio} onChange={event => onChange({ mobileImageAspectRatio: event.target.value as Draft["mobileImageAspectRatio"] })}>
          {collectionAspectRatios.map(ratio => <option key={ratio} value={ratio}>{ratio.replace(":", " : ")}</option>)}
        </select>
      </label>
    </div>
    <div className="collection-image-live-previews">
      <div className="collection-image-live-preview">
        <div className="collection-image-preview-heading"><b>Desktop preview</b><span>{draft.desktopImageAspectRatio}</span></div>
        <div
          className="collection-image-position-editor"
          style={previewStyle(draft.desktopImageAspectRatio)}
          onPointerDown={event => {
            activePointer.current = event.pointerId;
            event.currentTarget.setPointerCapture(event.pointerId);
            updateFromPointer(event);
          }}
          onPointerMove={event => {
            if (activePointer.current === event.pointerId) updateFromPointer(event);
          }}
          onPointerUp={event => {
            activePointer.current = null;
            if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
          }}
          onPointerCancel={() => { activePointer.current = null; }}
          aria-label="Drag to set collection image focal point"
        >
          {desktopImageUrl ? <img src={desktopImageUrl} alt="" style={imageStyle}/> : <span>Upload an image to preview</span>}
          {desktopImageUrl && <small>Drag to position</small>}
        </div>
      </div>
      <div className="collection-image-live-preview">
        <div className="collection-image-preview-heading"><b>Mobile preview</b><span>{draft.mobileImageAspectRatio}</span></div>
        <div className="collection-image-mobile-frame" style={previewStyle(draft.mobileImageAspectRatio)}>
          {mobileImageUrl ? <img src={mobileImageUrl} alt="" style={imageStyle}/> : <span>Using desktop image</span>}
        </div>
        {draft.mobileImageUrl && <small className="collection-image-preview-note">Separate mobile image selected</small>}
      </div>
    </div>
  </fieldset>;
}

function MediaField({ label, url, required, accept, video, onFile, onUrl }: { label: string; url: string | null | undefined; required?: boolean; accept: string; video?: boolean; onFile: (file: File) => void; onUrl: (url: string) => void }) {
  return <div className="content-media-field">
    <div className="content-media-head"><b>{label}{required ? " · required" : ""}</b>{url && <button className="text-button danger-text" type="button" onClick={() => onUrl("")}>Remove asset</button>}</div>
    {url && (video ? <video src={url} controls preload="metadata"/> : <img src={url} alt="Selected content preview"/>)}
    <label className="content-file-button"><Upload size={15}/> Upload {video ? "video" : "image"}<input type="file" accept={accept} onChange={event => { const file = event.target.files?.[0]; if (file) onFile(file); event.currentTarget.value = ""; }}/></label>
    <p className="field-note">{video ? "MP4 or WebM · up to 200 MB" : "JPEG, PNG or WebP · up to 10 MB"}</p>
  </div>;
}

export function AdminContent() {
  const content = useGetAdminSiteContent({ query: { queryKey: getGetAdminSiteContentQueryKey(), staleTime: 0, refetchOnMount: "always" } });
  const remove = useDeleteSiteContent();
  const client = useQueryClient();
  const [kind, setKind] = useState<Kind>("hero_slide");
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<SiteContentItem | null>(null);
  const [notice, setNotice] = useState("");
  const items = useMemo(() => (content.data?.items || []).filter(item => item.kind === kind).sort((a, b) => a.sortOrder - b.sortOrder), [content.data?.items, kind]);
  const createKind = (value: Kind) => { setKind(value); setCreating(true); };
  const deleteItem = (item: SiteContentItem) => {
    if (!window.confirm(`Delete “${item.title}”? This cannot be undone.`)) return;
    setNotice("");
    remove.mutate({ id: item.id }, { onSuccess: () => { void client.invalidateQueries({ queryKey: getGetAdminSiteContentQueryKey() }); void client.invalidateQueries({ queryKey: getGetSiteContentQueryKey() }); setNotice("Content removed."); }, onError: error => setNotice(readable(error)) });
  };
  const icon = kind === "hero_slide" || kind === "home_image" || kind === "care_image" ? <ImagePlus size={19}/> : kind === "customer_voice" ? <MessageSquareQuote size={19}/> : <Film size={19}/>;
  return <AdminLayout title="Storefront content" eyebrow="THE PUBLIC STOREFRONT" action={<button className="button button-primary" onClick={() => setCreating(true)}><Plus size={16}/> Add {labels[kind].replace(/s$/, "").toLowerCase()}</button>}>
     <div className="content-intro"><div className="content-intro-mark">{icon}</div><div><b>Shape what shoppers see.</b><p>Manage published stories, category descriptions, images and video across the storefront. Drafts remain private to this workroom.</p></div></div>
    <div className="content-tabs" role="tablist" aria-label="Content type">{(Object.keys(labels) as Kind[]).map(value => <button key={value} role="tab" aria-selected={kind === value} className={kind === value ? "active" : ""} onClick={() => setKind(value)}>{labels[value]}<span>{content.data?.items.filter(item => item.kind === value).length ?? "—"}</span></button>)}</div>
    {notice && <div className="inline-notice notice-error" role="status"><CircleAlert size={16}/>{notice}<button aria-label="Dismiss" onClick={() => setNotice("")}><X size={15}/></button></div>}
    {content.isLoading ? <div className="content-skeleton" aria-label="Loading content"><span/><span/><span/></div> : content.isError ? <div className="content-empty"><CircleAlert size={22}/><h2>Content could not load</h2><p>{readable(content.error)}</p><button className="button button-quiet" onClick={() => void content.refetch()}><RefreshCw size={15}/> Try again</button></div> :
      items.length ? <div className="content-item-list">{items.map(item => <article className="content-row" key={item.id}>
        <div className="content-preview">{item.kind === "video_post" ? item.imageUrl ? <img src={item.imageUrl} alt=""/> : <Film size={22}/> : item.imageUrl ? <img src={item.imageUrl} alt=""/> : <MessageSquareQuote size={22}/>}</div>
           <div className="content-row-copy"><span className="eyebrow">{item.kind === "home_image" ? item.placement === "fabric_tile" ? "Shop by Fabric" : item.placement === "weave_tile" ? "Shop by Weave" : "Shop by Collection" : item.kind === "video_post" && item.placement === OUR_STORY_VIDEO_PLACEMENT ? "Our Story video" : item.eyebrow || labels[item.kind]}</span><h2>{item.title}</h2><p>{item.kind === "customer_voice" ? item.body : item.kind === "video_post" ? item.body || "Video post" : item.body || item.altText || "No category description yet"}</p>{item.kind === "video_post" && item.placement === OUR_STORY_VIDEO_PLACEMENT && <small className="field-note">{videoSourceLabel(item.mediaUrl)}</small>}</div>
        <div className="content-row-state"><span className={`status-pill ${item.published ? "status-active" : "status-draft"}`}>{item.published ? "Published" : "Draft"}</span>{item.kind === "customer_voice" && <span className={`status-pill ${item.approved ? "status-active" : "status-draft"}`}>{item.approved ? "Approved" : "Needs approval"}</span>}</div>
         <div className="content-row-actions"><button className="text-button" onClick={() => setEditing(item)}><Pencil size={14}/> Edit</button>{item.kind === "video_post" && item.placement === OUR_STORY_VIDEO_PLACEMENT ? <span className="field-note">Protected</span> : <button className="text-button danger-text" disabled={remove.isPending} onClick={() => deleteItem(item)}><Trash2 size={14}/> Delete</button>}</div>
      </article>)}</div> : <div className="content-empty">{icon}<h2>No {labels[kind].toLowerCase()} yet</h2><p>Add a real piece of storefront content when it is ready. Nothing is shown publicly until it is published.</p><button className="button button-primary" onClick={() => setCreating(true)}><Plus size={16}/> Add {labels[kind].replace(/s$/, "").toLowerCase()}</button></div>}
     {(creating || editing) && <ContentEditor key={editing?.id || kind} item={editing || undefined} kind={editing?.kind || kind} existingItems={content.data?.items || []} onClose={() => { setCreating(false); setEditing(null); }}/>}
  </AdminLayout>;
}
