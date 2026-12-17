import { useEffect, useRef, useState, type CSSProperties } from "react";
import { ArrowLeft, ArrowRight, Pause, Play, RotateCcw } from "lucide-react";
import { Shell, base } from "./_shared";
import { getAvailableShopifyCollections, getPremiumCollections, getShopifyAttribute, isNewArrival, ShopifyProductCard, useShopifyCatalog } from "./ShopifyCatalog";
import { stateNames, statePaths, stateWeaves } from "./_reference";
import { useGetSiteContent, getGetSiteContentQueryKey, useGetCatalogCategories, type SiteContentItem } from "@workspace/api-client-react";
import type { CatalogCategory, ShopifyProduct } from "@workspace/api-client-react";
import { categoryHref, getCategoryChildren, getCategoryRoots } from "./catalogTaxonomy";
import { normalizeRegion } from "./_shared/catalog-filter";
import "./HomeMakingJourney.css";
import "./Home.css";

function Textile({pattern,label}:{pattern:string;label:string}){
 return <span className={"textile "+pattern} role="img" aria-label={label+" — illustrative textile pattern"}/>;
}
function categoryDescriptionTestId(section:string,name:string){
 return `text-${section}-description-${name.toLowerCase().replace(/[^a-z0-9]+/g,"-")}`;
}
export function PublishedHero({ slides }: { slides: SiteContentItem[] }) {
 const [active,setActive]=useState(0);
 useEffect(()=>{if(slides.length<2)return;const timer=window.setInterval(()=>setActive(index=>(index+1)%slides.length),6000);return()=>window.clearInterval(timer)},[slides.length]);
 const activeIndex=active%slides.length;
 const slide=slides[activeIndex];
 const touchStart=useRef<{x:number;y:number}|null>(null);
 const swipeClickGuard=useRef(0);
 const go=(direction:number)=>setActive(index=>(index+direction+slides.length)%slides.length);
 const finishSwipe=(end:{x:number;y:number})=>{
  const start=touchStart.current;
  touchStart.current=null;
  if(!start)return;
  const deltaX=end.x-start.x;
  const deltaY=end.y-start.y;
  if(Math.abs(deltaX)<45||Math.abs(deltaX)<=Math.abs(deltaY))return;
  swipeClickGuard.current=Date.now()+450;
  go(deltaX<0?1:-1);
 };
 return <section className="heritage-hero home-hero-carousel" aria-label="Featured handloom collection" onClickCapture={event=>{if(Date.now()<swipeClickGuard.current){event.preventDefault();event.stopPropagation();swipeClickGuard.current=0}}}>
  <div className="home-hero-images"
   onPointerDown={event=>{if(event.isPrimary&&event.pointerType!=="touch")touchStart.current={x:event.clientX,y:event.clientY}}}
   onPointerUp={event=>{if(event.pointerType!=="touch")finishSwipe({x:event.clientX,y:event.clientY})}}
   onPointerCancel={event=>{if(event.pointerType!=="touch")touchStart.current=null}}
   onTouchStart={event=>{if(event.touches.length!==1){touchStart.current=null;return}const touch=event.touches[0];touchStart.current={x:touch.clientX,y:touch.clientY}}}
   onTouchEnd={event=>{const touch=event.changedTouches[0];if(touch)finishSwipe({x:touch.clientX,y:touch.clientY})}}
   onTouchCancel={()=>{touchStart.current=null}}
    >{slides.map((item,index)=><img
     key={item.id}
     className={`home-hero-image${activeIndex===index?" is-active":""}`}
     src={item.imageUrl || ""}
     alt={activeIndex===index?item.altText || item.title:""}
     aria-hidden={activeIndex!==index}
     style={item.focalPointX !== null && item.focalPointY !== null ? { objectPosition: `${item.focalPointX}% ${item.focalPointY}%` } : undefined}
     fetchPriority={index===0?"high":"auto"}
     loading="eager"
    />)}<div className="home-hero-shade" aria-hidden="true"/>
   <div className="home-hero-content wrap"><div className="home-hero-copy" key={slide.id} role="group" aria-roledescription="slide" aria-label={`${active+1} of ${slides.length}`}>
    {slide.eyebrow && <span className="eyebrow">{slide.eyebrow}</span>}<h1>{slide.title}</h1>{slide.body && <p>{slide.body}</p>}
    {slide.ctaLabel && slide.ctaUrl && <a className="home-hero-cta" href={slide.ctaUrl}>{slide.ctaLabel}<ArrowRight size={15}/></a>}
   </div>
   {slides.length>1 && <div className="home-hero-controls" role="group" aria-label="Featured collection slides">{slides.map((item,index)=><button key={item.id} type="button" className={`home-hero-dot${activeIndex===index?" is-active":""}`} aria-label={`Show slide ${index+1}`} aria-pressed={activeIndex===index} onClick={()=>setActive(index)}/>)}</div>}
   </div>
  </div>
 </section>;
}
function HomeHeroCarousel(){
 const content=useGetSiteContent({query:{queryKey:getGetSiteContentQueryKey(),staleTime:60_000}});
 const slides=(content.data?.items||[]).filter(item=>item.kind==="hero_slide"&&item.published&&item.imageUrl).sort((a,b)=>a.sortOrder-b.sortOrder);
  if(content.isLoading)return <section className="heritage-hero home-hero-carousel home-hero-loading" aria-label="Featured handloom collection" aria-busy="true"/>;
  return slides.length?<PublishedHero slides={slides}/>:null;
}
const makingStages = [
  {id:"yarn",step:"01",note:"Preparation",title:"The Yarn Prep",copy:"Raw Fibers are cleaned, softened, and twisted into a strong and continuous thread",image:"/images/koushikii-home-yarn.svg",video:"/images/koushikii-home-yarn.mp4",alt:"A short video of yarn preparation for handloom weaving."},
  {id:"dye",step:"02",note:"Colour",title:"Bring in the colour",copy:"The yarn is first washed, then dipped in dye and squeezed by hand until the colour is just right. It is then rinsed and dried in the shade, ready for weaving.",image:"/images/koushikii-home-dye.svg",video:"/images/koushikii-home-dye.mp4",alt:"A short video showing the colouring stage of handloom preparation."},
  {id:"loom",step:"03",note:"Weaving",title:"Weave the cloth",copy:"Warp and weft meet at the handloom. Each pass of the shuttle brings the fabric a little closer to its finished form.",image:"/images/koushikii-home-loom.svg",video:"/images/koushikii-home-loom.mp4",alt:"A short video of a handloom in use."},
];
const loomMotionScriptLoads = new WeakMap<SVGSVGElement, Promise<void>>();
function loadLoomMotionOnce(svg: SVGSVGElement) {
 const existing=loomMotionScriptLoads.get(svg);
 if(existing)return existing;
 const loaded = new Promise<void>((resolve, reject) => {
  const script = document.createElement("script");
  script.src = `${import.meta.env.BASE_URL}loom-weaver-motion.js`;
  script.async = false;
  script.onload = () => resolve();
  script.onerror = () => {
   loomMotionScriptLoads.delete(svg);
   script.remove();
   reject(new Error("Could not load the loom motion script."));
  };
  document.body.appendChild(script);
 });
 loomMotionScriptLoads.set(svg, loaded);
 return loaded;
}
function MakingJourney(){
 const [stage,setStage]=useState(0);
 const [playing,setPlaying]=useState(false);
 const [reducedMotion,setReducedMotion]=useState(false);
 const [replay,setReplay]=useState(0);
 const [loomSvgMarkup,setLoomSvgMarkup]=useState<string|null>(null);
  const videoRef=useRef<HTMLVideoElement>(null);
 const loomSceneRef=useRef<HTMLDivElement>(null);
 const current=makingStages[stage];

 useEffect(()=>{
  let active=true;
  fetch(`${import.meta.env.BASE_URL}images/koushikii-home-loom-motion.svg`)
   .then(response=>{
    if(!response.ok)throw new Error(`Loom SVG request failed: ${response.status}`);
    return response.text();
   })
   .then(markup=>{if(active)setLoomSvgMarkup(markup);})
   .catch(error=>{if(active)console.error("Could not load the inline loom scene.",error);});
  return ()=>{active=false;};
 },[]);

 useEffect(()=>{
  if(current.id!=="loom")return;
  const svg=loomSceneRef.current?.querySelector("svg");
  if(svg)void loadLoomMotionOnce(svg).catch(error=>console.error(error));
 },[current.id,loomSvgMarkup]);

 useEffect(()=>{
  const media=window.matchMedia("(prefers-reduced-motion: reduce)");
  const update=()=>{setReducedMotion(media.matches);setPlaying(!media.matches);};
  update();
  media.addEventListener("change",update);
  return ()=>media.removeEventListener("change",update);
 },[]);

 useEffect(()=>{
  if(!playing)return;
   const timer=window.setInterval(()=>setStage(value=>(value+1)%makingStages.length),12000);
  return ()=>window.clearInterval(timer);
 },[playing]);

  useEffect(()=>{
   const video=videoRef.current;
   if(!video)return;
   if(playing){
    void video.play().catch(()=>setPlaying(false));
   }else{
    video.pause();
    video.currentTime=0;
   }
  },[playing,stage,replay]);

 const chooseStage=(index:number)=>{setStage((index+makingStages.length)%makingStages.length);setPlaying(false);};
 return <div className={`home-making-journey${playing?" is-playing":""}`} data-replay={replay}>
  <div className="home-making-scene">
     {current.id==="loom"&&loomSvgMarkup?
      <div key={`loom-${replay}`} ref={loomSceneRef} className="home-making-art home-making-inline-svg" role="img" aria-label={current.alt} dangerouslySetInnerHTML={{__html:loomSvgMarkup}}/>:
      playing?
       <video key={`${current.id}-${replay}`} ref={videoRef} className="home-making-art" src={current.video} poster={current.image} aria-label={current.alt} autoPlay muted playsInline preload="auto" onError={()=>setPlaying(false)}/>:
       <img key={`${current.id}-${replay}`} className="home-making-art" src={current.image} alt={current.alt} loading="eager"/>}
   <div className="home-making-caption"><span className="home-making-caption-mark" aria-hidden="true">✳</span><span>{current.note} · Handloom craft, in three moments</span></div>
   <div className="home-making-scene-index" aria-hidden="true">{current.step}<i>/</i>03</div>
   <div className="home-making-progress" key={`progress-${stage}-${replay}`}><span/></div>
  </div>
  <nav className="home-making-stages" aria-label="Stages in the handloom-making process">
   {makingStages.map((item,index)=><button key={item.id} type="button" className={stage===index?"active":""} aria-current={stage===index?"step":undefined} onClick={()=>chooseStage(index)}>
    <span className="home-making-step">{item.step}</span><span className="home-making-stage-copy"><span className="home-making-note">{item.note}</span><span className="home-making-title">{item.title}</span></span><ArrowRight className="home-making-stage-arrow" size={16} aria-hidden="true"/>
   </button>)}
  </nav>
  <div className="home-making-detail">
   <div className="home-making-detail-title"><span className="home-making-detail-kicker">Stage {current.step} · {current.note}</span><h3>{current.title}</h3></div>
   <p>{current.copy}</p>
  </div>
  <div className="home-making-controls">
   <div className="home-making-control-group">
    <button type="button" onClick={()=>chooseStage(stage-1)} aria-label="Previous craft stage"><ArrowLeft size={16}/></button>
    <button type="button" onClick={()=>chooseStage(stage+1)} aria-label="Next craft stage"><ArrowRight size={16}/></button>
    <button type="button" className="home-making-play" aria-pressed={playing} onClick={()=>setPlaying(value=>!value)}>{playing?<Pause size={14}/>:<Play size={14}/>} {playing?"Pause story":"Play story"}</button>
    <button type="button" onClick={()=>{setStage(0);setReplay(value=>value+1);setPlaying(true);}}><RotateCcw size={14}/> Replay</button>
   </div>
   <p className="home-making-disclaimer">{reducedMotion?"Auto-play is paused to respect your motion preference. Use Play story to start. ":""}Original illustrative artwork, not documentary footage or a record of one specific maker’s process. Methods vary across regions and makers.</p>
  </div>
 </div>;
}
function ProductCarousel({title,copy,collection,products,newArrivals=false}:{title:string;copy:string;collection?:ShopifyProduct["collections"][number];products:ShopifyProduct[];newArrivals?:boolean}){
  if(!products.length)return null;
  const destination=newArrivals?base+"Collections?new=1":collection?base+"Collections?collection="+encodeURIComponent(collection.handle):base+"Collections";
  return <section className="section home-product-section"><div className="wrap">
   <div className="section-head"><div><h2>{collection?.title||title}</h2><p>{copy}</p></div><a className="link" href={destination}>{collection&&!newArrivals?"View collection →":"View all pieces →"}</a></div>
   <div className="products" role="region" aria-label={collection?.title||title}>{products.slice(0,4).map(product=><ShopifyProductCard key={product.id} product={product}/>)}</div>
  </div></section>;
}
const koushikiiEditPreviewCategories: CatalogCategory[] = [
  {
    id: "preview-koushikii-edit-root",
    name: "Koushikii’s Edit",
    slug: "koushikiis-edit-preview",
    categoryType: "Koushikii’s Edit",
    productField: "koushikiiEdit",
    parentId: null,
    description: null,
    imageUrl: null,
    displayOrder: 0,
    visible: true,
    active: true,
    legacyValues: ["Koushikii’s Edit"],
    archivedAt: null,
    createdAt: "",
    updatedAt: "",
  },
  ...[
    { name: "Festive Edit", slug: "festive-edit", order: 1 },
    { name: "Everyday Edit", slug: "everyday-edit", order: 2 },
    { name: "Classic Drapes", slug: "classic-drapes", order: 3 },
  ].map(({ name, slug, order }): CatalogCategory => ({
    id: `preview-koushikii-edit-${slug}`,
    name,
    slug,
    categoryType: "Koushikii’s Edit",
    productField: "koushikiiEdit",
    parentId: "preview-koushikii-edit-root",
    description: "Preview-only sample category.",
    imageUrl: null,
    displayOrder: order,
    visible: true,
    active: true,
    legacyValues: [name],
    archivedAt: null,
    createdAt: "",
    updatedAt: "",
  })),
];

const koushikiiEditPreviewPieces = [
  { title: "Festive drape", category: "Festive Edit", pattern: "s2" },
  { title: "Everyday drape", category: "Everyday Edit", pattern: "s4" },
  { title: "Classic drape", category: "Classic Drapes", pattern: "s6" },
];

function KoushikiiEditSection({roots,categories,previewSamples}:{roots:CatalogCategory[];categories:CatalogCategory[];previewSamples:boolean}){
  const primaryRoot=roots.length===1?roots[0]:roots.find(category=>/koushikii.*edit/i.test(category.name.replace(/[’']/g,"")));
  const isSingleEditRoot=Boolean(primaryRoot&&roots.length===1&&/koushikii.*edit/i.test(primaryRoot.name.replace(/[’']/g,"")));
  const cards=isSingleEditRoot&&primaryRoot?getCategoryChildren(categories,primaryRoot.id):roots;
  const heading=isSingleEditRoot&&primaryRoot?primaryRoot.name:"Koushikii’s Edit";
  const description=previewSamples
    ?"Preview-only categories and illustrations. They are not saved or connected to real products."
    :isSingleEditRoot&&primaryRoot?.description?.trim()?primaryRoot.description.trim():"Explore handloom edits curated by Koushikii.";
  const shopAllHref=previewSamples?"#koushikii-edit-sample-pieces":isSingleEditRoot&&primaryRoot?categoryHref(primaryRoot):base+"Collections";
  return <section className="section home-koushikii-edit-section" id="koushikii-edit">
    <div className="wrap">
      <div className="section-head">
        <div><span className="eyebrow">KOUSHIKII’S EDIT</span><h2>{heading}</h2><p>{description}</p></div>
        <a className="link" href={shopAllHref}>Shop all →</a>
      </div>
      {cards.length?
        <div className="weave-grid home-koushikii-edit-grid" role="region" aria-label="Koushikii’s Edit categories">
          {cards.map((category,index)=>{
            const cardContent=<>
              {category.imageUrl?<img src={category.imageUrl} alt="" loading="lazy"/>:<Textile pattern={`s${index%6+1}`} label={`Illustrative handloom pattern for ${category.name}`}/>}
              <h3>{category.name}</h3>
              {category.description?.trim()&&<p>{category.description}</p>}
              <small>{previewSamples?"Preview category · not saved":"Shop "+category.name+" →"}</small>
            </>;
            return previewSamples
              ? <article key={category.id} className="home-koushikii-edit-card">{cardContent}</article>
              : <a key={category.id} className="home-koushikii-edit-card" href={categoryHref(category)}>{cardContent}</a>;
          })}
        </div>
        :<div className="home-koushikii-edit-empty">
          <div className="home-koushikii-edit-motif"><Textile pattern="s4" label="Illustrative handloom pattern for Koushikii’s Edit"/></div>
          <p>New edits are being curated. Please check back soon.</p>
          <a className="link" href={shopAllHref}>Explore the edit →</a>
        </div>}
      {previewSamples&&<div className="home-koushikii-edit-preview" id="koushikii-edit-sample-pieces">
        <div className="home-koushikii-edit-preview-heading">
          <span className="eyebrow">DEVELOPMENT PREVIEW · NOT FOR SALE</span>
          <h3>Illustrative sample pieces</h3>
          <p>Pattern artwork only. These are not real product listings and have no product photos, prices, or availability.</p>
        </div>
        <div className="home-koushikii-edit-preview-grid">
          {koushikiiEditPreviewPieces.map((piece)=><article className="home-koushikii-edit-preview-card" key={piece.category}>
            <Textile pattern={piece.pattern} label={`Illustrative textile pattern for ${piece.title}`}/>
            <div>
              <span className="home-koushikii-edit-preview-badge">Preview sample</span>
              <h4>{piece.title}</h4>
              <p>Sample category: {piece.category}</p>
            </div>
          </article>)}
        </div>
      </div>}
    </div>
  </section>;
}
function PremiumFeature({collections}:{collections:ReturnType<typeof getPremiumCollections>}){
  if(!collections.length)return null;
  return <section className="section home-premium-section"><div className="wrap"><div className="premium home-premium-collections">
   <div className="home-premium-copy">
    <span className="eyebrow">Premium Collection</span>
    <h2>For the days<br/>you will remember.</h2>
    <p>Browse collections and regional traditions with premium handloom pieces.</p>
    <a className="btn gold" href={base+"Collections?premium=1"}>Explore premium <ArrowRight size={14}/></a>
   </div>
   <div className="home-premium-tiles" role="group" aria-label="Premium collections and regional traditions">
    {collections.map(({title,premiumProducts},index)=>{
      return <a
        className="home-premium-collection"
        key={title}
        href={`${base}Collections?premium=1&premiumCategory=${encodeURIComponent(title)}`}
        aria-label={`${title}, ${premiumProducts.length} premium ${premiumProducts.length===1?"piece":"pieces"}`}
      >
       <span className="home-premium-art">
        <Textile pattern={`s${index%6+1}`} label={`${title} textile pattern`}/>
       </span>
       <span className="home-premium-collection-copy">
        <strong>{title}</strong>
        <small>{premiumProducts.length} premium {premiumProducts.length===1?"piece":"pieces"} <ArrowRight size={13}/></small>
       </span>
      </a>;
    })}
   </div>
  </div></div></section>
}
function IndiaWeaves({products}:{products:ShopifyProduct[]}){
 const [selected,setSelected]=useState("tn");
 const info=stateWeaves[selected];
  const selectedRegion=stateNames[selected]||"";
  const hasRegionProducts=products.some(product=>normalizeRegion(getShopifyAttribute(product,"region"))===normalizeRegion(selectedRegion));
 return <section className="section"><div className="wrap">
   <div className="section-head"><div><span className="eyebrow">Tap the map. Meet the loom.</span><h2>The Loom Atlas</h2><p>Every piece has a hometown. Tap around to see the heritage behind your fit.</p></div></div>
  <div className="map-layout"><div>
   {Object.keys(statePaths).length?<svg className="india-map" viewBox="0 0 612 696" role="group" aria-label="Explore the client's original India state map">
    {Object.entries(statePaths).map(([code,d])=><path key={code} d={d} fill={selected===code?"#b22222":stateWeaves[code]?"#d4a23b":"#e2d5b8"} stroke="#886c49" strokeWidth=".8" tabIndex={0} role="button" aria-label={stateNames[code]} aria-pressed={selected===code} onMouseEnter={()=>setSelected(code)} onFocus={()=>setSelected(code)} onClick={()=>setSelected(code)} onKeyDown={e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();setSelected(code)}}}/>)}
   </svg>:<div className="empty"><h3>Explore by state</h3><p>Choose a state from the list to discover its textiles.</p></div>}
   <p className="muted" style={{fontSize:11}}>Select, focus or tap a state. Gold marks regions with weave notes.<br/>Client-supplied illustrative map; not a political boundary reference.</p>
  </div><div className="map-info">
   <label htmlFor="weave-state" className="eyebrow">Choose a region</label>
   <select id="weave-state" className="state-select" value={selected} onChange={e=>setSelected(e.target.value)}>{Object.entries(stateNames).map(([code,name])=><option key={code} value={code}>{name}</option>)}</select>
   <h3>{stateNames[selected]||"Tamil Nadu"}</h3>
    {info?<ul>{info[1].map(([name,description])=><li key={name}><strong>{name}</strong><br/><span style={{fontSize:12,color:"#eddbc0"}}>{description}</span></li>)}</ul>:<p>Explore regional textile traditions and maker stories.</p>}
       {hasRegionProducts&&<a className="btn gold" href={base+"Collections?region="+encodeURIComponent(selectedRegion)}>{`Shop ${selectedRegion} pieces`} <ArrowRight size={14}/></a>}
      <p style={{fontSize:10}}>Regional notes are illustrative and do not certify product origin.</p>
  </div></div>
 </div></section>
}
type HomeTilePlacement = "fabric_tile" | "weave_tile" | "regional_handloom_tile";
type HomeImageTile = SiteContentItem & { placement: HomeTilePlacement | null };
const cssAspectRatio = (ratio: string | null | undefined, fallback: string) => (ratio || fallback).replace(":", " / ");

export function HomeCollectionTileImage({ item, index = 0 }: { item?: HomeImageTile; index?: number }) {
  const title = item?.title || "Regional handloom";
  const style = {
    "--home-collection-desktop-ratio": cssAspectRatio(item?.desktopImageAspectRatio, "4:3"),
    "--home-collection-mobile-ratio": cssAspectRatio(item?.mobileImageAspectRatio, "5:4"),
  } as CSSProperties;
  const imageStyle: CSSProperties = {
    objectFit: item?.imageFit || "cover",
    objectPosition: `${item?.focalPointX ?? 50}% ${item?.focalPointY ?? 50}%`,
  };
  return <div className="home-collection-image" style={style}>
    {item?.imageUrl
      ? <picture>
          {item.mobileImageUrl && <source media="(max-width: 767px)" srcSet={item.mobileImageUrl}/>}
          <img src={item.imageUrl} alt={item.altText || title} loading="lazy" style={imageStyle}/>
        </picture>
      : <Textile pattern={`s${(index % 6) + 1}`} label={title}/>}
  </div>;
}

export function DynamicHomeTiles({items,placement}:{items:(SiteContentItem & {placement:HomeTilePlacement|null})[];placement:HomeTilePlacement}){
  const fallback=base+"Collections";
  const isFabric=placement==="fabric_tile";
  const isRegionalHandloom=placement==="regional_handloom_tile";
  const className=isFabric?"fabric-grid":isRegionalHandloom?"weave-grid home-collection-track":"taxonomy-link-grid technique-link-grid";
  return <div className={className}>{items.map((item,index)=><a key={item.id} className={isFabric?"fabric-card":""} href={item.ctaUrl||(isRegionalHandloom?`${fallback}?regionalHandloom=${encodeURIComponent(item.title)}`:fallback)}>
   {isRegionalHandloom
     ? <HomeCollectionTileImage item={item} index={index}/>
     : item.imageUrl
     ? <img className={isFabric||isRegionalHandloom?"dynamic-home-tile-image":"dynamic-home-weave-image"} src={item.imageUrl} alt={item.altText||item.title} loading="lazy"/>
     : <Textile pattern={isFabric?(item.title==="Silk"?"silk":item.title==="Cotton-Silk"?"cotton-silk":item.title==="Others"?"blends":"cotton"):`s${(index%6)+1}`} label={item.title}/>}
   {isFabric ? (
     <>
       <h3>{item.title}</h3>
       {item.body && <p>{item.body}</p>}
       {item.ctaLabel && <span className="link">{item.ctaLabel} →</span>}
     </>
   ) : isRegionalHandloom ? (
      <>
        <h3>{item.title}</h3>
        <span className="eyebrow" style={{fontSize:9}}>Handloom · Shop now →</span>
      </>
   ) : (
     <>
       <span>{item.title}</span>
        {item.body?.trim()&&<p className="home-weave-description">{item.body.trim()}</p>}
        <small>Shop {item.title} →</small>
     </>
   )}
  </a>)}</div>;
}
export function Reviews({items}:{items:SiteContentItem[]}){
  const customerVoices=items;
  const trackRef = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(0);
  if(!customerVoices.length)return null;
  const scrollToPhoto = (index:number) => {
    const track = trackRef.current;
    const card = track?.children[index] as HTMLElement | undefined;
    if (!track || !card) return;
    const left = card.getBoundingClientRect().left - track.getBoundingClientRect().left + track.scrollLeft;
    const behavior = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
    track.scrollTo({left, behavior});
    setActive(index);
  };
  const move = (direction:number) => scrollToPhoto((active + direction + customerVoices.length) % customerVoices.length);
  const updateActive = () => {
    const track = trackRef.current;
    if (!track) return;
    const left = track.getBoundingClientRect().left;
    const cards = Array.from(track.children) as HTMLElement[];
    let nearest = 0;
    let distance = Number.POSITIVE_INFINITY;
    cards.forEach((card,index) => {
      const currentDistance = Math.abs(card.getBoundingClientRect().left - left);
      if (currentDistance < distance) {
        nearest = index;
        distance = currentDistance;
      }
    });
    setActive(nearest);
  };

  return <section className="section customer-voices"><div className="wrap">
   <div className="customer-voices-heading"><h2>Customer voices</h2><p>The everyday life of a textile matters, too.</p></div>
   <div className="customer-reel">
    <button type="button" className="customer-reel-arrow is-prev" aria-label="Previous customer photo" onClick={()=>move(-1)}><ArrowLeft size={17}/></button>
    <div className="customer-review-track" ref={trackRef} role="region" aria-label="Customer photographs" tabIndex={0} onScroll={updateActive}>
     {customerVoices.map((customer,index)=><article className="customer-review-card" key={customer.id}>
       {customer.imageUrl&&<img src={customer.imageUrl} alt={customer.altText||customer.title} loading="lazy"/>}
       <span className="customer-photo-label">Customer voice</span>
      <span className="customer-photo-index" aria-hidden="true">{String(index+1).padStart(2,"0")}</span>
      <div className="customer-review-content">
        {customer.eyebrow&&<span className="review-pending">{customer.eyebrow}</span>}
        <h3>{customer.title}</h3>
        <p>{customer.body}</p>
      </div>
     </article>)}
    </div>
    <button type="button" className="customer-reel-arrow is-next" aria-label="Next customer photo" onClick={()=>move(1)}><ArrowRight size={17}/></button>
   </div>
   <div className="customer-reel-pagination" role="group" aria-label="Customer photo navigation">
    {customerVoices.map((customer,index)=><button key={customer.id} type="button" aria-label={`Show customer voice ${index+1}`} aria-pressed={active===index} onClick={()=>scrollToPhoto(index)}><span/></button>)}
    <span className="customer-reel-status" role="status" aria-live="polite">{String(active+1).padStart(2,"0")} / {String(customerVoices.length).padStart(2,"0")}</span>
   </div>
  </div></section>
 }
export function Home(){
 const siteContent=useGetSiteContent({query:{queryKey:getGetSiteContentQueryKey(),staleTime:60_000}});
  const storefrontCatalog=useShopifyCatalog();
  const categoryQuery=useGetCatalogCategories();
  const categories=categoryQuery.data?.categories||[];
  const requestedEditPreview=import.meta.env.DEV&&typeof window!=="undefined"&&new URLSearchParams(window.location.search).get("previewKoushikiiEdit")==="samples";
  const hasKoushikiiEditRoot=categories.some(category=>category.productField==="koushikiiEdit"&&category.parentId===null);
  const previewSamples=requestedEditPreview&&!hasKoushikiiEditRoot;
  const displayCategories=previewSamples?[...categories,...koushikiiEditPreviewCategories]:categories;
   const storefrontProducts=storefrontCatalog.data?.products||[];
   const availableCollections=getAvailableShopifyCollections(storefrontProducts);
   const premiumCollections=getPremiumCollections(storefrontProducts);
  const newArrivalsCollection=availableCollections.find(item=>item.title.trim().toLowerCase()==="new arrivals");
  const newArrivalProducts=storefrontProducts.filter(product=>
    isNewArrival(product)||(newArrivalsCollection&&product.collections.some(item=>item.handle===newArrivalsCollection.handle)),
  );
  const published=siteContent.data?.items||[];
  const homeTiles=published.filter(item=>item.kind==="home_image"&&item.published) as (SiteContentItem & {placement:HomeTilePlacement|null})[];
   const fabricCategories=getCategoryRoots(categories,"fabric");
   const fabricCards=fabricCategories.map((category,index)=>{
    const name=category.name;
     const patterns=["cotton","silk","cotton-silk","s1","s2","s3"];
     const pattern=patterns[index%patterns.length];
     const categoryAliases=new Set([category.name,...category.legacyValues].map(value=>value.trim().toLowerCase()));
     const tile=homeTiles.find(item=>item.placement==="fabric_tile"&&categoryAliases.has(item.title.trim().toLowerCase()));
     return {name,pattern,tile,category};
  });
    const regionalCategories=getCategoryRoots(categories,"regionalHandloom");
    const homeCollectionLinks=regionalCategories.map(category=>({key:`regional:${category.id}`,title:category.name,category}));
    const editRoots=getCategoryRoots(displayCategories,"koushikiiEdit");
 const voices=published.filter(item=>item.kind==="customer_voice"&&item.published&&item.approved&&Boolean(item.body?.trim())).sort((a,b)=>a.sortOrder-b.sortOrder);
 return <Shell>
  <HomeHeroCarousel/>

    <section className="section home-fabric-section" id="fabric"><div className="wrap"><div className="section-head"><div><h2>Shop by Fabric</h2><p>Curated for you.</p></div></div>
      {fabricCards.length?<div className="fabric-grid home-horizontal-track" role="region" aria-label="Shop by Fabric" tabIndex={0}>
        {fabricCards.map(item=><a className="fabric-card" key={item.category.id} href={categoryHref(item.category)}>
          {item.category.imageUrl||item.tile?.imageUrl?<img className="dynamic-home-tile-image" src={item.category.imageUrl||item.tile?.imageUrl||""} alt={item.tile?.altText||item.name} loading="lazy"/>:<Textile pattern={item.pattern} label={item.name}/>}
         <h3>{item.name}</h3><p data-testid={categoryDescriptionTestId("home-fabric",item.name)}>{item.tile?.body?.trim()||item.category.description?.trim()||"Explore published pieces in this category."}</p><span className="link">Shop {item.name} →</span>
       </a>)}
       </div>:<p role="status" className="shopify-catalog-status">{storefrontCatalog.isLoading?"Loading available fabrics…":storefrontCatalog.isError?"We couldn’t load the product list. Try the collections page again shortly.":"Fabric categories appear when published products have a fabric value."}</p>}
  </div></section>
       <KoushikiiEditSection roots={editRoots} categories={displayCategories} previewSamples={previewSamples}/>
      <PremiumFeature collections={premiumCollections}/>
      <ProductCarousel title="New Arrivals" copy="Discover the newest pieces in the collection." collection={newArrivalsCollection} products={newArrivalProducts} newArrivals/>
    <section className="section" id="making-process" style={{scrollMarginTop:110}}><div className="wrap"><div className="section-head"><div><span className="eyebrow">From yarn to you</span><h2>What it takes to weave a master piece</h2><p>Follow the journey of a handwoven piece in these steps, from preparing the yarn to weaving on the loom. Each fibre, region and weaver has their own way of doing it.</p></div></div><MakingJourney/></div></section>
   <IndiaWeaves products={storefrontProducts}/>
   <Reviews items={voices}/>
   <section className="section home-weave-section" id="shop-by-collection"><div className="wrap"><div className="section-head"><div><h2>Shop by Collection</h2><p>Explore regional weaves from across India.</p></div>{homeCollectionLinks.length>0&&<a href={base+"Collections"} className="link">All collections →</a>}</div>
        {homeCollectionLinks.length?<div className="weave-grid home-collection-track" role="region" aria-label="Shop by Collection" tabIndex={0}>{homeCollectionLinks.map((item,index)=>{
          const href=categoryHref(item.category);
          const category=item.category;
          const categoryAliases=new Set([category.name,...category.legacyValues].map(value=>value.trim().toLowerCase()));
          const tile=homeTiles.find(entry=>entry.placement==="regional_handloom_tile"&&categoryAliases.has(entry.title.trim().toLowerCase()));
          return <a key={item.key} className="home-collection-card" href={href}>
           <HomeCollectionTileImage item={tile} index={index}/>
          <h3>{item.title}</h3><span className="eyebrow" style={{fontSize:9}}>Handloom · Shop now →</span>
        </a>;
       })}</div>:<p role="status" className="shopify-catalog-status">{storefrontCatalog.isLoading?"Loading regional handlooms…":storefrontCatalog.isError?"We couldn’t load the product list. Try the collections page again shortly.":"Real regional handlooms appear here when published products have a tradition value; test and demo values are hidden."}</p>}
  </div></section>
      <section className="section" style={{paddingTop:12}}><div className="wrap home-guide-link"><a href={base+"Collections"}><span className="eyebrow">SHOP</span><h3>Find your saree.</h3><p>Browse by fabric, weave, region or colour.</p><span className="link">SHOP THE COLLECTION →</span></a><a href={base+"SareeCare"}><span className="eyebrow">CARE</span><h3>Make it last.</h3><p>Simple care tips for everything from everyday cotton to special-occasion silk.</p><span className="link">READ THE CARE GUIDE →</span></a></div></section>
 </Shell>
}
