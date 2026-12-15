import {shareCanvas} from './pwa.js';

const $=id=>document.getElementById(id);
const makeCanvas=(width,height)=>Object.assign(document.createElement('canvas'),{width,height});
const DPI=600,PAGE_W=4960,PAGE_H=7016;
const CARD_W=Math.round(85.6/25.4*DPI),CARD_H=Math.round(54/25.4*DPI);
const mmToPx=mm=>mm*DPI/25.4;
const sides={front:null,back:null};
let activeSide='front',activeHandle=-1,editorMap=null,enhanceTimer=0,mode='crystal',printUrl='',resetGeneration=0;

function setTab(view){
  const views={passport:'passportView',aadhaar:'aadhaarView',document:'documentView'};
  const names={passport:'Passport Photo Studio',aadhaar:'Aadhaar / ID Card Print',document:'Document / Page Print (Auto A4)'};
  Object.entries(views).forEach(([name,id])=>{
    $(id).hidden=name!==view;
    $(`${name}Tab`).classList.toggle('active',name===view);
    $(`${name}Tab`).setAttribute('aria-selected',String(name===view));
  });
  $('appTitle').textContent=names[view];
  document.title=names[view];
}
$('passportTab').addEventListener('click',()=>setTab('passport'));
$('aadhaarTab').addEventListener('click',()=>setTab('aadhaar'));
$('documentTab').addEventListener('click',()=>setTab('document'));

function setStatus(text){$('cardMsg').textContent=text}
function current(){return sides[activeSide]}
function releaseSource(bitmap){if(typeof bitmap?.close==='function')bitmap.close()}
function sameCorners(a,b){return a.every((point,index)=>Math.hypot(point.x-b[index].x,point.y-b[index].y)<.01)}
function updateCropControls(){
  const card=current(),dirty=!!card&&card.dirty;
  $('applyCrop').disabled=!card||!dirty;
  $('resetCorners').disabled=!card||sameCorners(card.corners,card.initialCorners);
  $('redetect').disabled=!card;
  document.querySelectorAll('.card-rotate').forEach(button=>{
    const side=button.dataset.side==='active'?activeSide:button.dataset.side;
    button.disabled=!sides[side];
  });
}
function updateSideButtons(){
  $('frontSlot').classList.toggle('active',activeSide==='front');
  $('backSlot').classList.toggle('active',activeSide==='back');
  const card=current();
  $('activeRotateSide').textContent=`${activeSide==='front'?'Front':'Back'}${card?` · ${card.rotation}°${card.mirrored?' · mirrored':''}`:''}`;
  $('editorHint').textContent=card?.dirty?'Corners changed. Apply the crop to update the straightened card and print sheet.':`Editing ${activeSide}: drag the four corner handles to the card edges.`;
  updateCropControls();
}
function disposeIfUnused(bitmap){
  if(bitmap&&!Object.values(sides).some(card=>card&&card.bitmap===bitmap))releaseSource(bitmap);
}
function setSide(side,card){
  const previous=sides[side];
  sides[side]=card;
  if(previous&&previous.bitmap!==card.bitmap)disposeIfUnused(previous.bitmap);
  $(`${side}Status`).textContent=card?`${card.bitmap.width} × ${card.bitmap.height} px · loaded`:'Not loaded';
  renderSheet();
  renderEditor();
}
function fallbackCorners(region){
  const padX=region.width*.045,padY=region.height*.045;
  const x1=region.x+padX,y1=region.y+padY,x2=region.x+region.width-padX,y2=region.y+region.height-padY;
  return [{x:x1,y:y1},{x:x2,y:y1},{x:x2,y:y2},{x:x1,y:y2}];
}
function detectCorners(bitmap,region={x:0,y:0,width:bitmap.width,height:bitmap.height}){
  const scale=Math.min(1,1000/Math.max(region.width,region.height));
  const width=Math.max(2,Math.round(region.width*scale)),height=Math.max(2,Math.round(region.height*scale));
  const sample=makeCanvas(width,height),ctx=sample.getContext('2d',{willReadFrequently:true});
  ctx.drawImage(bitmap,region.x,region.y,region.width,region.height,0,0,width,height);
  const data=ctx.getImageData(0,0,width,height).data,gray=new Float32Array(width*height);
  for(let i=0,j=0;i<data.length;i+=4,j++)gray[j]=data[i]*.299+data[i+1]*.587+data[i+2]*.114;
  const edges=[];
  for(let y=2;y<height-2;y++)for(let x=2;x<width-2;x++){
    const i=y*width+x;
    const gx=-gray[i-width-1]+gray[i-width+1]-2*gray[i-1]+2*gray[i+1]-gray[i+width-1]+gray[i+width+1];
    const gy=-gray[i-width-1]-2*gray[i-width]-gray[i-width+1]+gray[i+width-1]+2*gray[i+width]+gray[i+width+1];
    const strength=Math.hypot(gx,gy);
    if(strength>110)edges.push({x,y,sum:x+y,diff:x-y,strength});
  }
  if(edges.length<20)return fallbackCorners(region);
  const bounds=key=>edges.reduce((b,p)=>({min:Math.min(b.min,p[key]),max:Math.max(b.max,p[key])}),{min:Infinity,max:-Infinity});
  const select=(key,isMin)=>{
    const b=bounds(key),range=b.max-b.min,limit=range*.018;
    let best=null;
    for(const p of edges){
      if((isMin?p[key]<=b.min+limit:p[key]>=b.max-limit)&&(!best||p.strength>best.strength))best=p;
    }
    return best;
  };
  const points=[select('sum',true),select('diff',false),select('sum',false),select('diff',true)];
  if(points.some(p=>!p))return fallbackCorners(region);
  const corners=points.map(p=>({x:region.x+p.x/scale,y:region.y+p.y/scale}));
  const area=Math.abs(corners.reduce((sum,p,i)=>{const q=corners[(i+1)%4];return sum+p.x*q.y-q.x*p.y},0)/2);
  if(area<region.width*region.height*.12||area>region.width*region.height*.99)return fallbackCorners(region);
  return corners;
}
function detectCard(bitmap,region){
  const corners=detectCorners(bitmap,region);
  return {bitmap,region,corners,initialCorners:corners.map(point=>({...point})),output:null,dirty:false,rotation:0,mirrored:false};
}
function transformPoint(point,width,height,transform){
  if(transform==='left')return {x:point.y,y:width-point.x};
  if(transform==='right')return {x:height-point.y,y:point.x};
  if(transform==='flip180')return {x:width-point.x,y:height-point.y};
  return {x:width-point.x,y:point.y};
}
function transformCorners(corners,width,height,transform){
  const order={left:[1,2,3,0],right:[3,0,1,2],flip180:[2,3,0,1],mirror:[1,0,3,2]}[transform];
  return order.map(index=>transformPoint(corners[index],width,height,transform));
}
function transformRegion(region,width,height,transform){
  const source=region||{x:0,y:0,width,height};
  const points=[
    {x:source.x,y:source.y},{x:source.x+source.width,y:source.y},
    {x:source.x+source.width,y:source.y+source.height},{x:source.x,y:source.y+source.height}
  ].map(point=>transformPoint(point,width,height,transform));
  const x=Math.min(...points.map(point=>point.x)),y=Math.min(...points.map(point=>point.y));
  const right=Math.max(...points.map(point=>point.x)),bottom=Math.max(...points.map(point=>point.y));
  return {x,y,width:right-x,height:bottom-y};
}
function renderUpdatedSide(side,description){
  const card=sides[side];if(!card)return;
  card.dirty=true;renderSheet();
  setStatus(`${description} · updating the straightened card…`);
  requestAnimationFrame(()=>{
    if(sides[side]!==card)return;
    card.dirty=false;
    if(!renderCards(side))card.dirty=true;
    if(activeSide===side){renderEditor();updateSideButtons()}
    renderSheet();
  });
}
function applyTransform(side,transform){
  const card=sides[side];if(!card)return;
  const oldBitmap=card.bitmap,oldWidth=oldBitmap.width,oldHeight=oldBitmap.height;
  const swapsDimensions=transform==='left'||transform==='right';
  const width=swapsDimensions?oldHeight:oldWidth,height=swapsDimensions?oldWidth:oldHeight;
  const canvas=makeCanvas(width,height),ctx=canvas.getContext('2d');
  ctx.translate(width/2,height/2);
  if(transform==='mirror')ctx.scale(-1,1);
  else ctx.rotate(({left:-90,right:90,flip180:180})[transform]*Math.PI/180);
  ctx.drawImage(oldBitmap,-oldWidth/2,-oldHeight/2,oldWidth,oldHeight);
  card.corners=transformCorners(card.corners,oldWidth,oldHeight,transform);
  card.initialCorners=transformCorners(card.initialCorners,oldWidth,oldHeight,transform);
  card.region=transformRegion(card.region,oldWidth,oldHeight,transform);
  card.bitmap=canvas;
  disposeIfUnused(oldBitmap);
  if(transform==='left')card.rotation=(card.rotation+270)%360;
  else if(transform==='right')card.rotation=(card.rotation+90)%360;
  else if(transform==='flip180')card.rotation=(card.rotation+180)%360;
  else card.mirrored=!card.mirrored;
  if(activeSide===side){renderEditor();updateSideButtons()}
  if(card.dirty)renderSheet();
  else renderUpdatedSide(side,`${side==='front'?'Front':'Back'} rotated`);
}

function editorDimensions(card){
  const scale=Math.min(1,720/card.bitmap.width,480/card.bitmap.height);
  return {width:Math.max(1,Math.round(card.bitmap.width*scale)),height:Math.max(1,Math.round(card.bitmap.height*scale)),scale};
}
function renderEditor(){
  const canvas=$('cardEditor'),ctx=canvas.getContext('2d');
  const card=current();
  if(!card){
    canvas.width=720;canvas.height=300;ctx.fillStyle='#f4f6f7';ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.fillStyle='#53676e';ctx.font='16px system-ui';ctx.textAlign='center';ctx.fillText('Upload a card image to adjust its corners',canvas.width/2,canvas.height/2);
    editorMap=null;return;
  }
  const {width,height,scale}=editorDimensions(card);
  if(canvas.width!==width)canvas.width=width;
  if(canvas.height!==height)canvas.height=height;
  ctx.drawImage(card.bitmap,0,0,width,height);
  const points=card.corners.map(p=>({x:p.x*scale,y:p.y*scale}));
  ctx.beginPath();points.forEach((p,i)=>i?ctx.lineTo(p.x,p.y):ctx.moveTo(p.x,p.y));ctx.closePath();
  ctx.fillStyle='rgba(242,183,5,.15)';ctx.fill();
  ctx.strokeStyle='#f2b705';ctx.lineWidth=3;ctx.stroke();
  points.forEach((p,i)=>{
    ctx.beginPath();ctx.arc(p.x,p.y,11,0,Math.PI*2);ctx.fillStyle='#14333b';ctx.fill();
    ctx.strokeStyle='#fff';ctx.lineWidth=3;ctx.stroke();
    ctx.fillStyle='#fff';ctx.font='bold 12px system-ui';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText(String(i+1),p.x,p.y);
  });
  editorMap={scale};
}
function pointerPosition(event){
  const rect=$('cardEditor').getBoundingClientRect();
  return {x:(event.clientX-rect.left)*$('cardEditor').width/rect.width,y:(event.clientY-rect.top)*$('cardEditor').height/rect.height};
}
$('cardEditor').addEventListener('pointerdown',event=>{
  const card=current();if(!card||!editorMap)return;
  const p=pointerPosition(event),scale=editorMap.scale;
  activeHandle=card.corners.findIndex(c=>Math.hypot(c.x*scale-p.x,c.y*scale-p.y)<22);
  if(activeHandle>=0){$('cardEditor').setPointerCapture(event.pointerId);event.preventDefault()}
});
$('cardEditor').addEventListener('pointermove',event=>{
  const card=current();if(!card||activeHandle<0||!editorMap)return;
  const p=pointerPosition(event),c=card.corners[activeHandle],scale=editorMap.scale;
  c.x=Math.max(0,Math.min(card.bitmap.width,p.x/scale));c.y=Math.max(0,Math.min(card.bitmap.height,p.y/scale));
  card.dirty=!sameCorners(card.corners,card.initialCorners);
  renderEditor();updateCropControls();renderSheet();
});
$('cardEditor').addEventListener('pointerup',()=>{activeHandle=-1});
$('cardEditor').addEventListener('pointercancel',()=>{activeHandle=-1});

function solveHomography(corners,destWidth,destHeight){
  const destination=[[0,0],[destWidth,0],[destWidth,destHeight],[0,destHeight]],matrix=[];
  corners.forEach((p,i)=>{
    const [x,y]=destination[i],u=p.x,v=p.y;
    matrix.push([x,y,1,0,0,0,-u*x,-u*y,u]);
    matrix.push([0,0,0,x,y,1,-v*x,-v*y,v]);
  });
  for(let i=0;i<8;i++){
    let pivot=i;
    for(let r=i+1;r<8;r++)if(Math.abs(matrix[r][i])>Math.abs(matrix[pivot][i]))pivot=r;
    if(Math.abs(matrix[pivot][i])<1e-10)throw new Error('The selected corners do not form a usable card shape.');
    [matrix[i],matrix[pivot]]=[matrix[pivot],matrix[i]];
    const divisor=matrix[i][i];for(let c=i;c<9;c++)matrix[i][c]/=divisor;
    for(let r=0;r<8;r++)if(r!==i){const factor=matrix[r][i];for(let c=i;c<9;c++)matrix[r][c]-=factor*matrix[i][c]}
  }
  return matrix.map(row=>row[8]);
}
function makeSource(card){
  const longest=Math.max(card.bitmap.width,card.bitmap.height),scale=Math.min(1,5000/longest);
  const width=Math.max(1,Math.round(card.bitmap.width*scale)),height=Math.max(1,Math.round(card.bitmap.height*scale));
  const canvas=makeCanvas(width,height),ctx=canvas.getContext('2d',{willReadFrequently:true});
  ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='high';ctx.drawImage(card.bitmap,0,0,width,height);
  return {pixels:ctx.getImageData(0,0,width,height).data,width,height,scale};
}
function enhanceCard(card){
  if(!card)return null;
  const source=makeSource(card),corners=card.corners.map(p=>({x:p.x*source.scale,y:p.y*source.scale}));
  const [a,b,c,d,e,f,g,h]=solveHomography(corners,CARD_W,CARD_H);
  const output=makeCanvas(CARD_W,CARD_H),ctx=output.getContext('2d'),image=ctx.createImageData(CARD_W,CARD_H),dst=image.data,base=new Uint8ClampedArray(dst.length),src=source.pixels;
  const brightness=+$('docBrightness').value,contrast=1+(+$('docContrast').value)/100;
  const sharpness=mode==='original' ? .35 : mode==='bw' ? .65 : .55;
  for(let y=0;y<CARD_H;y++){
    const rowDen=h*y+1,rowX=b*y+c,rowY=e*y+f;
    for(let x=0;x<CARD_W;x++){
      const den=g*x+rowDen,sourceX=(a*x+rowX)/den,sourceY=(d*x+rowY)/den;
      const di=(y*CARD_W+x)*4;
      if(sourceX<0||sourceY<0||sourceX>=source.width-1||sourceY>=source.height-1){base[di]=base[di+1]=base[di+2]=255;base[di+3]=255;continue}
      const x0=Math.floor(sourceX),y0=Math.floor(sourceY),fx=sourceX-x0,fy=sourceY-y0,si=(y0*source.width+x0)*4;
      const r0=src[si]*(1-fx)+src[si+4]*fx,r1=src[si+source.width*4]*(1-fx)+src[si+source.width*4+4]*fx;
      const g0=src[si+1]*(1-fx)+src[si+5]*fx,g1=src[si+source.width*4+1]*(1-fx)+src[si+source.width*4+5]*fx;
      const b0=src[si+2]*(1-fx)+src[si+6]*fx,b1=src[si+source.width*4+2]*(1-fx)+src[si+source.width*4+6]*fx;
      const red=r0*(1-fy)+r1*fy,green=g0*(1-fy)+g1*fy,blue=b0*(1-fy)+b1*fy;
      const lum=red*.299+green*.587+blue*.114;
      const saturation=Math.max(red,green,blue)-Math.min(red,green,blue);
      const whiten=mode==='crystal'&&saturation<58&&lum>112?Math.min(.82,(lum-112)/125*.82):mode==='original'&&saturation<45&&lum>145?Math.min(.4,(lum-145)/110*.4):0;
      const lift=Math.max(0,220-lum)*whiten;
      let outR=mode==='bw'?lum:red+lift,outG=mode==='bw'?lum:green+lift,outB=mode==='bw'?lum:blue+lift;
      outR=(outR-128)*contrast+128+brightness;outG=(outG-128)*contrast+128+brightness;outB=(outB-128)*contrast+128+brightness;
      if(mode==='bw'){outR=(outR-128)*1.18+128;outG=(outG-128)*1.18+128;outB=(outB-128)*1.18+128}
      base[di]=Math.max(0,Math.min(255,outR));base[di+1]=Math.max(0,Math.min(255,outG));base[di+2]=Math.max(0,Math.min(255,outB));
      base[di+3]=255;
    }
  }
  for(let y=0;y<CARD_H;y++)for(let x=0;x<CARD_W;x++){
    const i=(y*CARD_W+x)*4;
    for(let channel=0;channel<3;channel++){
      const center=base[i+channel];
      const left=base[(y*CARD_W+Math.max(0,x-1))*4+channel],right=base[(y*CARD_W+Math.min(CARD_W-1,x+1))*4+channel];
      const above=base[(Math.max(0,y-1)*CARD_W+x)*4+channel],below=base[(Math.min(CARD_H-1,y+1)*CARD_W+x)*4+channel];
      const edge=center-(left+right+above+below)/4;
      dst[i+channel]=Math.max(0,Math.min(255,center+edge*sharpness));
    }
    dst[i+3]=255;
  }
  ctx.putImageData(image,0,0);
  card.output=output;
  return output;
}
function scheduleEnhancement(){
  $('printCards').disabled=true;$('downloadCards').disabled=true;
  setStatus('Updating card enhancement and print preview…');
  clearTimeout(enhanceTimer);
  enhanceTimer=setTimeout(()=>{renderCards();renderSheet()},140);
}
function renderCards(onlySide=null){
  let success=true;
  for(const side of ['front','back']){
    const card=sides[side],canvas=$(`${side}Preview`),ctx=canvas.getContext('2d');
    ctx.fillStyle='#f4f6f7';ctx.fillRect(0,0,canvas.width,canvas.height);
    if(!card){ctx.fillStyle='#64757b';ctx.font='14px system-ui';ctx.textAlign='center';ctx.fillText('Not loaded',canvas.width/2,canvas.height/2);continue}
    try{
      const output=card.dirty||(onlySide&&side!==onlySide)?card.output:enhanceCard(card);
      card.error='';
      if(output){ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='high';ctx.drawImage(output,0,0,canvas.width,canvas.height)}
    }catch(error){console.error(error);card.error=error.message;setStatus(`${side==='front'?'Front':'Back'} render failed: ${error.message}`);success=false}
  }
  return success;
}
function drawBorder(ctx,x,y,width,height,thickness){
  if(thickness<=0)return;
  const t=Math.min(thickness,Math.floor(Math.min(width,height)/2));
  ctx.fillStyle='#000';
  ctx.fillRect(x,y,width,t);ctx.fillRect(x,y+height-t,width,t);
  ctx.fillRect(x,y+t,t,height-2*t);ctx.fillRect(x+width-t,y+t,t,height-2*t);
}
function renderAadhaarA4(){
  const canvas=$('cardSheet'),ctx=canvas.getContext('2d'),front=sides.front,back=sides.back;
  const outputs=[front,back].filter(card=>card?.output);
  const hasPendingCrop=[front,back].some(card=>card?.dirty);
  const canPrint=!!(front?.output&&back?.output&&!front.dirty&&!back.dirty&&!front.error&&!back.error);
  $('printCards').disabled=!canPrint;$('downloadCards').disabled=!canPrint;$('shareCards').disabled=!canPrint;
  ctx.fillStyle='#fff';ctx.fillRect(0,0,PAGE_W,PAGE_H);
  if(outputs.length){
    try{
      ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='high';
      const top=Math.round(mmToPx(+$('cardTop').value)),border=+$('cardBorder').value;
      const gap=Math.round(mmToPx(4));
      if($('cardLayout').value==='side'){
        const total=CARD_W*2+gap,x=Math.round((PAGE_W-total)/2);
        if(front?.output){ctx.drawImage(front.output,x,top);drawBorder(ctx,x,top,CARD_W,CARD_H,border)}
        if(back?.output){ctx.drawImage(back.output,x+CARD_W+gap,top);drawBorder(ctx,x+CARD_W+gap,top,CARD_W,CARD_H,border)}
      }else{
        const x=Math.round((PAGE_W-CARD_W)/2),backY=top+CARD_H+gap;
        if(front?.output){ctx.drawImage(front.output,x,top);drawBorder(ctx,x,top,CARD_W,CARD_H,border)}
        if(back?.output){ctx.drawImage(back.output,x,backY);drawBorder(ctx,x,backY,CARD_W,CARD_H,border)}
      }
    }catch(error){
      console.error(error);$('printCards').disabled=true;$('downloadCards').disabled=true;
      setStatus(`A4 canvas render failed: ${error.message}`);return;
    }
  }
  if(front?.error||back?.error)setStatus(`Card processing failed: ${front?.error||back?.error}`);
  else if(hasPendingCrop)setStatus('Crop adjustment pending. Click Apply Crop & Straighten to update the A4 preview.');
  else if(front?.output&&back?.output)setStatus('Front and Back ready · card dimensions 85.6 × 54 mm.');
  else if(front?.output)setStatus('Front preview is live. Add Back to print both sides.');
  else if(back?.output)setStatus('Back preview is live. Add Front to print both sides.');
  else if(front||back)setStatus('Processing card image…');
  else setStatus('Choose Front and Back photos, or upload a full-page image.');
}
const renderSheet=renderAadhaarA4;
function getImageFile(file,side){
  if(!file)return;
  if(!file.type.startsWith('image/')){setStatus('Choose a JPG, PNG, or other image file.');return}
  const generation=resetGeneration;
  createImageBitmap(file,{imageOrientation:'from-image'}).then(bitmap=>{
    if(generation!==resetGeneration){bitmap.close();return}
    setSide(side,detectCard(bitmap));
    activeSide=side;updateSideButtons();renderEditor();renderCards();renderSheet();
  }).catch(error=>{if(generation===resetGeneration){console.error(error);setStatus('Could not read that image. Try a JPG or PNG file.')}});
}
function splitFullPage(bitmap){
  const old=[...new Set(Object.values(sides).filter(Boolean).map(card=>card.bitmap))];
  const landscape=bitmap.width/bitmap.height>3.1;
  let frontRegion,backRegion;
  if(landscape){
    frontRegion={x:0,y:0,width:bitmap.width/2,height:bitmap.height};
    backRegion={x:bitmap.width/2,y:0,width:bitmap.width/2,height:bitmap.height};
  }else{
    frontRegion={x:0,y:0,width:bitmap.width,height:bitmap.height/2};
    backRegion={x:0,y:bitmap.height/2,width:bitmap.width,height:bitmap.height/2};
  }
  sides.front=detectCard(bitmap,frontRegion);sides.back=detectCard(bitmap,backRegion);
  old.forEach(previous=>disposeIfUnused(previous));
  $('frontStatus').textContent=`${bitmap.width} × ${bitmap.height} px · full-page crop`;
  $('backStatus').textContent=`${bitmap.width} × ${bitmap.height} px · full-page crop`;
  activeSide='front';updateSideButtons();renderEditor();renderCards();renderSheet();
  setStatus('Full-page image split into Front and Back crops. Adjust either crop using its corner handles.');
}

$('frontSlot').addEventListener('click',()=>{activeSide='front';updateSideButtons();renderEditor()});
$('backSlot').addEventListener('click',()=>{activeSide='back';updateSideButtons();renderEditor()});
$('chooseFront').addEventListener('click',()=>$('frontFile').click());
$('chooseBack').addEventListener('click',()=>$('backFile').click());
$('captureCard').addEventListener('click',()=>$('cardCameraFile').click());
$('cardCameraFile').addEventListener('change',e=>{getImageFile(e.target.files[0],activeSide);e.target.value=''});
$('chooseFull').addEventListener('click',()=>$('fullFile').click());
$('frontFile').addEventListener('change',e=>{getImageFile(e.target.files[0],'front');e.target.value=''});
$('backFile').addEventListener('change',e=>{getImageFile(e.target.files[0],'back');e.target.value=''});
$('fullFile').addEventListener('change',e=>{
  const file=e.target.files[0];e.target.value='';
  if(!file)return;
  if(!file.type.startsWith('image/')){setStatus('Choose an image file for the full-page card.');return}
  const generation=resetGeneration;
  createImageBitmap(file,{imageOrientation:'from-image'}).then(bitmap=>{
    if(generation!==resetGeneration){bitmap.close();return}
    splitFullPage(bitmap);
  }).catch(error=>{if(generation===resetGeneration){console.error(error);setStatus('Could not read the full-page image.')}});
});
$('cardDrop').addEventListener('click',e=>{if(e.target.id!=='activeFile')$('activeFile').click()});
$('activeFile').addEventListener('change',e=>{getImageFile(e.target.files[0],activeSide);e.target.value=''});
$('cardDrop').addEventListener('dragover',e=>{e.preventDefault();$('cardDrop').classList.add('over')});
$('cardDrop').addEventListener('dragleave',()=> $('cardDrop').classList.remove('over'));
$('cardDrop').addEventListener('drop',e=>{e.preventDefault();$('cardDrop').classList.remove('over');getImageFile(e.dataTransfer.files[0],activeSide)});
document.addEventListener('paste',event=>{
  if($('aadhaarView').hidden)return;
  const items=event.clipboardData?.items;if(!items)return;
  const item=[...items].find(candidate=>candidate.type.startsWith('image/'));
  const file=item?.getAsFile();
  if(file){event.preventDefault();getImageFile(file,activeSide)}
});
$('applyCrop').addEventListener('click',()=>{
  if(current()?.dirty)renderUpdatedSide(activeSide,`${activeSide==='front'?'Front':'Back'} crop applied and straightened`);
});
$('resetCorners').addEventListener('click',()=>{
  const card=current();if(!card)return;
  card.corners=card.initialCorners.map(point=>({...point}));
  card.dirty=false;renderUpdatedSide(activeSide,'Corners reset to the detected card edges');
});
$('redetect').addEventListener('click',()=>{
  const card=current();if(!card)return;
  card.corners=detectCorners(card.bitmap,card.region);
  card.initialCorners=card.corners.map(point=>({...point}));card.dirty=false;
  renderUpdatedSide(activeSide,'Card edges auto-detected');
});
document.querySelectorAll('.card-rotate').forEach(button=>button.addEventListener('click',()=>{
  const side=button.dataset.side==='active'?activeSide:button.dataset.side;
  applyTransform(side,button.dataset.transform);
}));
document.querySelectorAll('.mode-button').forEach(button=>button.addEventListener('click',()=>{
  mode=button.dataset.mode;document.querySelectorAll('.mode-button').forEach(item=>item.classList.toggle('active',item===button));scheduleEnhancement();
}));
for(const id of ['docBrightness','docContrast'])$(id).addEventListener('input',scheduleEnhancement);
$('cardLayout').addEventListener('change',renderSheet);
$('cardTop').addEventListener('input',()=>{$('cardTopValue').value=$('cardTop').value;renderSheet()});
$('cardUp').addEventListener('click',()=>{$('cardTop').value=Math.max(0,+$('cardTop').value-5);$('cardTop').dispatchEvent(new Event('input'))});
$('cardDown').addEventListener('click',()=>{$('cardTop').value=Math.min(250,+$('cardTop').value+5);$('cardTop').dispatchEvent(new Event('input'))});
$('cardBorder').addEventListener('input',()=>{
  const width=+$('cardBorder').value;
  $('cardBorderValue').value=`${width}px / ${(width*25.4/DPI).toFixed(2)}mm`;renderSheet();
});
window.addEventListener('customer-reset',()=>{
  resetGeneration++;clearTimeout(enhanceTimer);
  [...new Set(Object.values(sides).filter(Boolean).map(card=>card.bitmap))].forEach(releaseSource);
  sides.front=sides.back=null;activeSide='front';activeHandle=-1;mode='crystal';
  ['frontFile','backFile','fullFile','activeFile','cardCameraFile'].forEach(id=>$(id).value='');
  $('docBrightness').value=0;$('docContrast').value=12;
  document.querySelectorAll('.mode-button[data-mode]').forEach(button=>button.classList.toggle('active',button.dataset.mode==='crystal'));
  $('cardLayout').value='side';$('cardTop').value=3;$('cardTopValue').value=3;$('cardBorder').value=12;$('cardBorderValue').value='12px / 0.51mm';
  $('frontStatus').textContent='Not loaded';$('backStatus').textContent='Not loaded';
  if(printUrl)URL.revokeObjectURL(printUrl);printUrl='';
  $('print').removeAttribute('src');
  const sheet=$('cardSheet').getContext('2d');sheet.fillStyle='#fff';sheet.fillRect(0,0,PAGE_W,PAGE_H);
  updateSideButtons();renderEditor();renderCards();renderSheet();
  setStatus('Ready for the next customer. Upload Front and Back photos or a full-page image.');
});

async function canvasBlob(canvas){
  return new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(new Error('The browser could not create the PNG.')),'image/png'));
}
function addDpiChunk(bytes){
  const chunk=new Uint8Array(21),view=new DataView(chunk.buffer);
  view.setUint32(0,9);chunk.set([112,72,89,115],4);
  const ppm=Math.round(DPI/0.0254);view.setUint32(8,ppm);view.setUint32(12,ppm);chunk[16]=1;
  let crc=~0;for(const value of chunk.subarray(4,17)){crc^=value;for(let bit=0;bit<8;bit++)crc=crc>>>1^(0xedb88320&-(crc&1))}
  view.setUint32(17,~crc>>>0);
  return new Blob([bytes.subarray(0,33),chunk,bytes.subarray(33)],{type:'image/png'});
}
$('downloadCards').addEventListener('click',async()=>{
  try{
    const blob=addDpiChunk(new Uint8Array(await (await canvasBlob($('cardSheet'))).arrayBuffer()));
    const url=URL.createObjectURL(blob),link=document.createElement('a');
    link.href=url;link.download='aadhaar_id_cards_A4.png';link.click();setTimeout(()=>URL.revokeObjectURL(url),5000);
  }catch(error){console.error(error);setStatus(error.message)}
});
$('shareCards').addEventListener('click',()=>shareCanvas($('cardSheet'),'aadhaar_id_cards_A4.png',$('cardMsg')));
$('printCards').addEventListener('click',async()=>{
  try{
    const blob=await canvasBlob($('cardSheet'));
    if(printUrl)URL.revokeObjectURL(printUrl);
    printUrl=URL.createObjectURL(blob);
    const image=$('print');image.src=printUrl;await image.decode();window.print();
  }catch(error){console.error(error);setStatus(`Could not prepare print preview: ${error.message}`)}
});
window.addEventListener('afterprint',()=>{if(printUrl){URL.revokeObjectURL(printUrl);printUrl=''}});

updateSideButtons();renderEditor();renderCards();renderSheet();
