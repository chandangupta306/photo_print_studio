const installButton=document.getElementById('installApp');
const installDialog=document.getElementById('installHelp');
const installHelpText=document.getElementById('installHelpText');
let installPrompt=null;

function isInstalled(){
  return window.matchMedia('(display-mode: standalone)').matches||window.navigator.standalone===true;
}

function updateInstallButton(){
  installButton.hidden=!window.matchMedia('(max-width: 767px)').matches||isInstalled();
}

window.addEventListener('resize',updateInstallButton);
updateInstallButton();

window.addEventListener('beforeinstallprompt',event=>{
  event.preventDefault();
  installPrompt=event;
  updateInstallButton();
  installButton.textContent='Install App';
});

window.addEventListener('appinstalled',()=>{
  installPrompt=null;
  installButton.hidden=true;
});

installButton.addEventListener('click',async()=>{
  if(installPrompt){
    const prompt=installPrompt;
    installPrompt=null;
    try{
      await prompt.prompt();
      const choice=await prompt.userChoice;
      if(choice.outcome==='accepted')installButton.hidden=true;
      else installButton.textContent='Install App on Phone';
    }catch(error){
      console.error(error);
      installHelpText.textContent=`The install prompt could not open: ${error.message}. Use your browser menu to install this app.`;
      installDialog.showModal();
    }
    return;
  }
  const isApple=/iphone|ipad|ipod/i.test(navigator.userAgent);
  installHelpText.textContent=isApple
    ?'In Safari, tap Share, then choose “Add to Home Screen”. The app needs to be served from a secure HTTPS address.'
    :'Open your browser menu and choose “Install app” or “Add to Home screen”. The app needs to be served from a secure HTTPS address.';
  installDialog.showModal();
});

document.getElementById('closeInstallHelp').addEventListener('click',()=>installDialog.close());

export async function shareCanvas(canvas,filename,statusElement){
  if(!navigator.share){
    statusElement.textContent='Image sharing is not available in this browser. Download the PNG to share it manually.';
    return;
  }
  try{
    const blob=await new Promise((resolve,reject)=>{
      canvas.toBlob(result=>result?resolve(result):reject(new Error('The browser could not create the PNG.')),'image/png');
    });
    const file=new File([blob],filename,{type:'image/png'});
    if(navigator.canShare&&!navigator.canShare({files:[file]})){
      statusElement.textContent='This browser cannot share image files. Download the PNG to share it manually.';
      return;
    }
    await navigator.share({files:[file],title:'A4 print image'});
    statusElement.textContent='A4 image shared.';
  }catch(error){
    if(error.name==='AbortError')return;
    console.error(error);
    statusElement.textContent=`Could not share the A4 image: ${error.message}`;
  }
}
