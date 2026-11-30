(() => {
  const origin=location.origin;
  const relay=(message,transfer=[])=>parent.postMessage(message,origin,transfer);
  const contentWindow=()=>document.querySelector('iframe[name="frameEditor"]')?.contentWindow;
  let editor;
  let objectURL;
  let pendingSave;
  let original;

  window.OO_FILE_STREAM_ONLY=true;

  function open({name,bytes,format,kind,theme,fonts}) {
    const isPDF=kind==='pdf';
    original={name,format,kind};
    window.toolhubOfficeFonts=fonts;
    if(!isPDF) objectURL=URL.createObjectURL(new Blob([bytes]));
    const config={
      width:'100%',
      height:'100%',
      type:'desktop',
      documentType:kind,
      localOpenFromBinary:isPDF,
      document:{
        title:name,
        fileType:format,
        key:crypto.randomUUID?.()??Array.from(crypto.getRandomValues(new Uint8Array(16)),
          byte=>byte.toString(16).padStart(2,'0')).join(''),
        ...(isPDF?{isForm:false,localOpenFromBinary:true}:{url:objectURL,directUrl:objectURL}),
        permissions:{edit:true,download:true,print:true}
      },
      editorConfig:{
        mode:'edit',
        lang:'en',
        user:{id:'local',name:'Local user'},
        customization:{about:true,autosave:false,forcesave:false,plugins:false,uiTheme:theme,
          compactHeader:false,toolbarNoTabs:false}
      },
      events:{
        onAppReady:()=>{ if(isPDF) editor.openDocument({buffer:bytes}); },
        onDocumentReady:()=>relay({type:'office-opened'}),
        onDocumentStateChange:({data})=>relay({type:'office-modified',modified:Boolean(data)}),
        onRequestClose:()=>relay({type:'office-close'}),
        onError:({data})=>reportError(data?.errorDescription||'ONLYOFFICE error '+(data?.errorCode??''))
      }
    };
    editor=new window.DocsAPI.DocEditor('editor',config);
  }

  function reportError(message) {
    const id=pendingSave?.id;
    clearSave();
    relay({type:'office-error',id,message});
  }

  function clearSave() {
    pendingSave?.listeners.abort();
    pendingSave=null;
  }

  function resumeWordLayout(frame,document) {
    const pages=document.FullRecalc.Id;
    const headers=document.HdrFtrRecalc.Id;
    if(pages!=null) {
      frame.clearTimeout(pages);
      document.ContinueRecalculationLoop(pages);
    } else if(headers!=null) {
      frame.clearTimeout(headers);
      document.private_RecalculateHdrFtrPageCountUpdate();
    }
  }

  async function exportWordPDF(frame,request) {
    const {Asc}=frame;
    const api=Asc.editor;
    const drawing=api.WordControl.m_oDrawingDocument;
    const document=api.WordControl.m_oLogicDocument;
    let previousPages=-1;
    let lastProgress=performance.now();
    let resuming=false;
    while(pendingSave===request&&(drawing.m_bIsDocumentCalculating||api.isLongAction())) {
      const pages=drawing.m_lCountCalculatePages;
      if(pages!==previousPages) {
        previousPages=pages;
        lastProgress=performance.now();
        relay({type:'office-progress',message:pages?'Laying out document · '+pages+(pages===1?' page':' pages'):'Laying out document'});
      }
      if(drawing.m_bIsDocumentCalculating&&(resuming||performance.now()-lastProgress>=500)) {
        resuming=true;
        resumeWordLayout(frame,document);
      }
      await new Promise(resolve=>setTimeout(resolve,resuming?32:80));
    }
    if(pendingSave!==request) return;
    relay({type:'office-progress',message:'Exporting PDF'});
    const options=new Asc.asc_CDownloadOptions(Asc.c_oAscFileType.PDF,true);
    options.asc_setIsSaveAs(true);
    api.asc_DownloadAs(options);
  }

  function save(data) {
    if(pendingSave) return;
    const frame=contentWindow();
    const listeners=new AbortController();
    pendingSave={id:data.id,format:data.format,listeners};
    frame.addEventListener('error',event=>reportError(event.message||'ONLYOFFICE could not export the file.'),{signal:listeners.signal});
    frame.addEventListener('unhandledrejection',event=>reportError(event.reason?.message||'ONLYOFFICE could not export the file.'),{signal:listeners.signal});
    if(original.kind==='word'&&data.format==='pdf') {
      const request=pendingSave;
      void exportWordPDF(frame,request).catch(error=>{
        if(pendingSave===request) reportError(error.message);
      });
      return;
    }
    if(data.format==='pdf') relay({type:'office-progress',message:'Exporting PDF'});
    if(original.kind==='cell'&&data.format==='pdf') {
      const {Asc}=frame;
      const print=new Asc.asc_CAdjustPrint();
      print.asc_setPrintType(Asc.c_oAscPrintType.EntireWorkbook);
      const options=new Asc.asc_CDownloadOptions(Asc.c_oAscFileType.PDF,true);
      options.asc_setAdvancedOptions(print);
      Asc.editor.asc_DownloadAs(options);
      return;
    }
    editor.downloadAs(data.format);
  }

  function receiveBytes(data) {
    if(!(data.buffer instanceof ArrayBuffer)||!data.buffer.byteLength) return;
    if(pendingSave) {
      if(data.fileType!==pendingSave.format) return;
      const {id}=pendingSave;
      clearSave();
      relay({type:'office-saved',id,bytes:data.buffer},[data.buffer]);
    } else if(data.fileType===original.format) {
      relay({type:'office-native-save',bytes:data.buffer},[data.buffer]);
    } else if(/^[a-z0-9]{1,10}$/.test(data.fileType)) {
      const link=document.createElement('a');
      link.href=URL.createObjectURL(new Blob([data.buffer]));
      link.download=original.name.replace(/\.[^.]*$/,'')+'.'+data.fileType;
      link.click();
      setTimeout(()=>URL.revokeObjectURL(link.href),1000);
    }
  }

  addEventListener('message',event=>{
    if(event.origin!==origin) return;
    const data=event.data;
    if(!data) return;
    if(event.source===parent&&data.type==='office-presentation-command'&&original?.kind==='slide') {
      try { window.toolhubPresentationCommand(contentWindow(),data.action,data.index); }
      catch { relay({type:'office-presentation-error'}); }
      return;
    }
    try {
      if(event.source===parent&&data.type==='office-open'&&!editor) open(data);
      if(event.source===parent&&data.type==='office-save'&&editor) save(data);
      if(event.source===contentWindow()&&data.type==='onlyoffice-file-stream') receiveBytes(data);
    } catch(error) { reportError(error.message); }
  });
  addEventListener('pagehide',()=>{
    if(objectURL) URL.revokeObjectURL(objectURL);
  },{once:true});

  if(window.DocsAPI) relay({type:'office-ready'});
  else reportError('The ONLYOFFICE browser assets are missing.');
})();
