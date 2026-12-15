import {shareCanvas} from './pwa.js';

const $=id=>document.getElementById(id);
const makeCanvas=(width,height)=>Object.assign(document.createElement('canvas'),{width,height});
const DPI=300,PAGE_W=2480,PAGE_H=3508,PREVIEW_W=1240,PREVIEW_H=1754;
const pages=[];
let currentPage=0,fitMode='smart',enhancement='auto',renderTimer=0,printUrls=[],loadGeneration=0;

function message(text){$('documentMessage').textContent=text}
function activePage(){return pages[currentPage]}
function updatePageControls(){
  const count=pages.length;
  $('pageCount').textContent=count?`Page ${currentPage+1} of ${count}`:'No pages loaded';
  $('previousPage').disabled=count<2||currentPage===0;
  $('nextPage').disabled=count<2||currentPage===count-1;
  $('removePage').disabled=!count;
  $('printDocument').disabled=!count;
  $('downloadDocument').disabled=!count;
  $('shareDocument').disabled=!count;
  document.querySelectorAll('.rotation-button').forEach(button=>button.classList.toggle('active',!!activePage()&&+button.dataset.rotation===activePage().rotation));
}
function clamp(value,min,max){return Math.max(min,Math.min(max,value))}
function documentGeometry(page,width,height){
  const rotated=page.rotation%180!==0;
  const orientedWidth=rotated?page.bitmap.height:page.bitmap.width,orientedHeight=rotated?page.bitmap.width:page.bitmap.height;
  const margin=width*(4/210),availableWidth=width-2*margin,availableHeight=height-2*(height*(4/297));
  const contained=Math.min(availableWidth/orientedWidth,availableHeight/orientedHeight);
  const covered=Math.max(width/orientedWidth,height/orientedHeight);
  const scale=(fitMode==='smart'?contained:covered)*(+$('pageScale').value/100);
  const drawWidth=page.bitmap.width*scale,drawHeight=page.bitmap.height*scale;
  return {drawWidth,drawHeight,orientedHeight:rotated?drawWidth:drawHeight};
}
function drawDocument(page,width,height){
  const canvas=makeCanvas(width,height),ctx=canvas.getContext('2d',{willReadFrequently:true});
  ctx.fillStyle='#fff';ctx.fillRect(0,0,width,height);
  if(!page)return canvas;
  const {drawWidth,drawHeight,orientedHeight}=documentGeometry(page,width,height);
  const top=+$('documentTop').value*(height/297);
  ctx.save();ctx.translate(width/2,top+orientedHeight/2);ctx.rotate(page.rotation*Math.PI/180);
  ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='high';
  ctx.drawImage(page.bitmap,-drawWidth/2,-drawHeight/2,drawWidth,drawHeight);ctx.restore();
  cleanDocument(ctx,width,height);
  return canvas;
}
function setTopMargin(value){
  const top=clamp(Math.round(value),0,250);
  $('documentTop').value=top;$('documentTopValue').value=`${top} mm`;
  schedulePreview();
}
function centerCurrentPage(){
  const page=activePage();if(!page)return;
  const {orientedHeight}=documentGeometry(page,PREVIEW_W,PREVIEW_H);
  const centeredPixels=Math.max(0,(PREVIEW_H-orientedHeight)/2);
  setTopMargin(centeredPixels*297/PREVIEW_H);
}
function cleanDocument(ctx,width,height){
  const image=ctx.getImageData(0,0,width,height),data=image.data,source=data.slice();
  const brightness=+$('documentBrightness').value,contrast=1+(+$('documentContrast').value)/100;
  const sharpness=+$('documentSharpness').value/100;
  const paperStrength=enhancement==='auto' ? .72 : enhancement==='bw' ? .8 : .12;
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const i=(y*width+x)*4,r=source[i],g=source[i+1],b=source[i+2];
    const luma=r*.299+g*.587+b*.114,saturation=Math.max(r,g,b)-Math.min(r,g,b);
    const paper=clamp((luma-88)/150,0,1)*clamp((112-saturation)/112,0,1)*paperStrength;
    const left=(y*width+Math.max(0,x-1))*4,right=(y*width+Math.min(width-1,x+1))*4;
    const up=(Math.max(0,y-1)*width+x)*4,down=(Math.min(height-1,y+1)*width+x)*4;
    let red=r+(255-r)*paper+(r-(source[left]+source[right]+source[up]+source[down])/4)*sharpness;
    let green=g+(255-g)*paper+(g-(source[left+1]+source[right+1]+source[up+1]+source[down+1])/4)*sharpness;
    let blue=b+(255-b)*paper+(b-(source[left+2]+source[right+2]+source[up+2]+source[down+2])/4)*sharpness;
    if(enhancement==='bw'){red=green=blue=luma+(255-luma)*paper}
    red=(red-128)*contrast+128+brightness;green=(green-128)*contrast+128+brightness;blue=(blue-128)*contrast+128+brightness;
    if(enhancement==='bw'){red=(red-128)*1.25+128;green=(green-128)*1.25+128;blue=(blue-128)*1.25+128}
    data[i]=clamp(red,0,255);data[i+1]=clamp(green,0,255);data[i+2]=clamp(blue,0,255);
  }
  ctx.putImageData(image,0,0);
}
function renderPreview(){
  const page=activePage(),preview=$('documentPreview'),ctx=preview.getContext('2d');
  ctx.fillStyle='#fff';ctx.fillRect(0,0,PREVIEW_W,PREVIEW_H);
  if(!page){updatePageControls();message('Upload an image to preview its A4 fit.');return}
  try{
    const output=drawDocument(page,PREVIEW_W,PREVIEW_H);
    ctx.drawImage(output,0,0);
    updatePageControls();
    message(`${pages.length} page${pages.length===1?'':'s'} ready · top margin ${$('documentTop').value} mm · ${fitMode==='smart'?'Smart Fit keeps the full image inside A4.':'Cover fills A4; page edges may be cropped.'}`);
  }catch(error){console.error(error);message(`Could not render this page: ${error.message}`)}
}
function schedulePreview(){
  updatePageControls();clearTimeout(renderTimer);renderTimer=setTimeout(renderPreview,100);
}
async function addFiles(fileList){
  const incoming=Array.from(fileList||[]).filter(file=>file.type==='image/jpeg'||file.type==='image/png'||file.type==='image/webp');
  if(!incoming.length){message('Choose JPG, PNG, or WEBP page images.');return}
  const generation=loadGeneration,firstNew=pages.length;let added=0;
  message(`Loading ${incoming.length} page image${incoming.length===1?'':'s'}…`);
  for(const file of incoming){
    try{
      const bitmap=await createImageBitmap(file,{imageOrientation:'from-image'});
      if(generation!==loadGeneration){bitmap.close();return}
      pages.push({bitmap,rotation:0,name:file.name||'Pasted document'});
      added++;
    }catch(error){if(generation===loadGeneration){console.error(error);message(`Could not read ${file.name||'an image'}: ${error.message}`)}}
  }
  if(added){currentPage=firstNew;renderPreview();message(`${added} page image${added===1?'':'s'} added. Current page is ready.`)}
  else updatePageControls();
}
function currentRotation(degrees){
  const page=activePage();if(!page)return;
  page.rotation=degrees;
  document.querySelectorAll('.rotation-button').forEach(button=>button.classList.toggle('active',+button.dataset.rotation===degrees));
  schedulePreview();
}
$('chooseDocuments').addEventListener('click',()=>$('documentFiles').click());
$('captureDocument').addEventListener('click',()=>$('documentCameraFile').click());
$('documentCameraFile').addEventListener('change',event=>{addFiles(event.target.files);event.target.value=''});
$('documentFiles').addEventListener('change',event=>{addFiles(event.target.files);event.target.value=''});
$('documentDrop').addEventListener('click',()=>$('documentFiles').click());
$('documentDrop').addEventListener('dragover',event=>{event.preventDefault();$('documentDrop').classList.add('over')});
$('documentDrop').addEventListener('dragleave',()=>$('documentDrop').classList.remove('over'));
$('documentDrop').addEventListener('drop',event=>{event.preventDefault();$('documentDrop').classList.remove('over');addFiles(event.dataTransfer.files)});
document.addEventListener('paste',event=>{
  if($('documentView').hidden)return;
  const items=event.clipboardData?.items;if(!items)return;
  const files=Array.from(items).filter(item=>item.type==='image/jpeg'||item.type==='image/png'||item.type==='image/webp').map(item=>item.getAsFile()).filter(Boolean);
  if(files.length){event.preventDefault();addFiles(files)}
});
$('previousPage').addEventListener('click',()=>{currentPage=Math.max(0,currentPage-1);renderPreview()});
$('nextPage').addEventListener('click',()=>{currentPage=Math.min(pages.length-1,currentPage+1);renderPreview()});
$('removePage').addEventListener('click',()=>{
  const removed=pages.splice(currentPage,1)[0];if(removed)removed.bitmap.close();
  currentPage=Math.max(0,Math.min(currentPage,pages.length-1));renderPreview();
});
$('smartFit').addEventListener('click',()=>{fitMode='smart';$('smartFit').classList.add('active');$('coverFit').classList.remove('active');schedulePreview()});
$('coverFit').addEventListener('click',()=>{fitMode='cover';$('coverFit').classList.add('active');$('smartFit').classList.remove('active');schedulePreview()});
$('pageScale').addEventListener('input',()=>{$('pageScaleValue').value=`${$('pageScale').value}%`;schedulePreview()});
$('documentTop').addEventListener('input',()=>setTopMargin($('documentTop').value));
$('moveDocumentUp').addEventListener('click',()=>setTopMargin(+$('documentTop').value-5));
$('moveDocumentDown').addEventListener('click',()=>setTopMargin(+$('documentTop').value+5));
$('documentTopZero').addEventListener('click',()=>setTopMargin(0));
$('documentTopCenter').addEventListener('click',centerCurrentPage);
document.querySelectorAll('.rotation-button').forEach(button=>button.addEventListener('click',()=>currentRotation(+button.dataset.rotation)));
document.querySelectorAll('[data-enhancement]').forEach(button=>button.addEventListener('click',()=>{
  enhancement=button.dataset.enhancement;
  document.querySelectorAll('[data-enhancement]').forEach(item=>item.classList.toggle('active',item===button));
  schedulePreview();
}));
for(const id of ['documentBrightness','documentContrast','documentSharpness'])$(id).addEventListener('input',schedulePreview);

function addDpiChunk(bytes){
  const chunk=new Uint8Array(21),view=new DataView(chunk.buffer);
  view.setUint32(0,9);chunk.set([112,72,89,115],4);
  const pixelsPerMeter=Math.round(DPI/0.0254);view.setUint32(8,pixelsPerMeter);view.setUint32(12,pixelsPerMeter);chunk[16]=1;
  let crc=~0;for(const value of chunk.subarray(4,17)){crc^=value;for(let bit=0;bit<8;bit++)crc=crc>>>1^(0xedb88320&-(crc&1))}
  view.setUint32(17,~crc>>>0);
  return new Blob([bytes.subarray(0,33),chunk,bytes.subarray(33)],{type:'image/png'});
}
function canvasBlob(canvas){
  return new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(new Error('The browser could not create the A4 PNG.')),'image/png'));
}
$('downloadDocument').addEventListener('click',async()=>{
  const page=activePage();if(!page)return;
  $('downloadDocument').disabled=true;
  try{
    const canvas=drawDocument(page,PAGE_W,PAGE_H),blob=addDpiChunk(new Uint8Array(await (await canvasBlob(canvas)).arrayBuffer()));
    const url=URL.createObjectURL(blob),link=document.createElement('a');
    link.href=url;link.download=`document_A4_page_${currentPage+1}.png`;link.click();setTimeout(()=>URL.revokeObjectURL(url),5000);
    message(`Downloaded page ${currentPage+1} at 300 DPI.`);
  }catch(error){console.error(error);message(`Download failed: ${error.message}`)}
  finally{$('downloadDocument').disabled=!pages.length}
});
$('shareDocument').addEventListener('click',async()=>{
  const page=activePage();if(!page)return;
  try{
    const canvas=drawDocument(page,PAGE_W,PAGE_H);
    await shareCanvas(canvas,`document_A4_page_${currentPage+1}.png`,$('documentMessage'));
  }catch(error){console.error(error);message(`Could not prepare the A4 image for sharing: ${error.message}`)}
});
function releasePrintPages(){
  document.body.classList.remove('document-print');
  $('printPages').replaceChildren();
  printUrls.forEach(url=>URL.revokeObjectURL(url));printUrls=[];
}
$('printDocument').addEventListener('click',async()=>{
  if(!pages.length)return;
  $('printDocument').disabled=true;message(`Preparing ${pages.length} high-resolution A4 page${pages.length===1?'':'s'}…`);
  releasePrintPages();
  try{
    for(let i=0;i<pages.length;i++){
      const image=document.createElement('img'),canvas=drawDocument(pages[i],PAGE_W,PAGE_H),url=URL.createObjectURL(await canvasBlob(canvas));
      printUrls.push(url);image.className='print-page';image.alt=`Document page ${i+1}`;image.src=url;
      $('printPages').append(image);await image.decode();
    }
    document.body.classList.add('document-print');
    message(`Opening print preview for ${pages.length} A4 page${pages.length===1?'':'s'}.`);
    window.print();
  }catch(error){console.error(error);releasePrintPages();message(`Could not prepare print preview: ${error.message}`)}
  finally{$('printDocument').disabled=!pages.length}
});
window.addEventListener('afterprint',releasePrintPages);
window.addEventListener('customer-reset',()=>{
  loadGeneration++;clearTimeout(renderTimer);
  pages.splice(0).forEach(page=>page.bitmap.close());
  currentPage=0;fitMode='smart';enhancement='auto';
  $('documentFiles').value='';$('documentCameraFile').value='';$('pageScale').value=100;$('pageScaleValue').value='100%';
  $('documentTop').value=3;$('documentTopValue').value='3 mm';
  $('documentBrightness').value=0;$('documentContrast').value=10;$('documentSharpness').value=45;
  $('smartFit').classList.add('active');$('coverFit').classList.remove('active');
  document.querySelectorAll('[data-enhancement]').forEach(button=>button.classList.toggle('active',button.dataset.enhancement==='auto'));
  releasePrintPages();$('print').removeAttribute('src');
  renderPreview();message('Ready for the next customer. Upload one or more document page images.');
});

updatePageControls();
renderPreview();
