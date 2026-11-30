const assert=require('node:assert/strict');
const {once}=require('node:events');
const {join}=require('node:path');
const {spawn}=require('node:child_process');
const {chromium}=require(process.env.TOOLHUB_PLAYWRIGHT||'playwright');

async function run() {
  const external=process.env.TOOLHUB_TEST_URL;
  const server=external?null:spawn('python3',['server.py','--port','0'],{stdio:['ignore','pipe','inherit']});
  const browsers=[];
  try {
    const base=external??(await once(server.stdout,'data'))[0].toString().trim().split(' ').at(-1);
    const args=process.env.TOOLHUB_BROWSER_SINGLE_PROCESS==='1'?
      ['--single-process','--no-zygote','--disable-gpu']:[];
    const launch={args,channel:process.env.TOOLHUB_BROWSER_CHANNEL};
    for(let index=0;index<2;index++) browsers.push(await chromium.launch(launch));
    const host=await browsers[0].newPage();
    const phone=await browsers[1].newPage({viewport:{width:390,height:844}});
    const errors=[];
    for(const page of [host,phone]) page.on('pageerror',error=>errors.push(error.message));
    await host.goto(base);
    await host.locator('[data-picker]').setInputFiles(join(__dirname,'fixtures','presentation-remote.pptx'));
    await host.locator('[data-files] [data-kind]').first().click({button:'right'});
    await host.getByRole('button',{name:'Open in Office',exact:true}).click();
    await host.getByRole('button',{name:'Presentation remote',exact:true}).click({timeout:80000});
    const pairing=host.getByRole('textbox',{name:'Pairing link'});
    await pairing.waitFor();
    await host.getByRole('img',{name:'Pairing QR code'}).waitFor();
    const link=new URL(await pairing.inputValue());
    assert.equal(link.origin,base);
    assert.equal(link.pathname,'/presentation-remote.html');
    assert.equal(link.search,'');
    assert.equal(new URLSearchParams(link.hash.slice(1)).has('key'),await host.evaluate(()=>window.isSecureContext));
    await phone.goto(link.href);
    await phone.getByText('Slide 1 of 3',{exact:true}).waitFor();
    await phone.getByText('Presenter note 1',{exact:true}).waitFor();
    assert.equal(new URL(phone.url()).hash,'');
    assert.ok(await phone.locator('#slide').evaluate(image=>image.complete&&image.naturalWidth>0));
    await host.getByRole('button',{name:'Start slideshow'}).click();
    await phone.getByText('Connected.',{exact:true}).waitFor();
    await phone.getByRole('button',{name:'Next',exact:true}).click();
    await phone.getByText('Slide 2 of 3',{exact:true}).waitFor();
    await phone.getByText('Presenter note 2',{exact:true}).waitFor();
    await phone.getByText('More controls',{exact:true}).click();
    await phone.getByRole('img',{name:'Next slide'}).waitFor();
    await phone.getByRole('button',{name:'Last slide',exact:true}).click();
    await phone.getByText('Slide 3 of 3',{exact:true}).waitFor();
    await phone.getByRole('button',{name:'Previous',exact:true}).click();
    await phone.getByText('Slide 2 of 3',{exact:true}).waitFor();
    await phone.getByRole('button',{name:'Full screen',exact:true}).click();
    await phone.getByRole('button',{name:'Exit full screen',exact:true}).click();
    await phone.getByRole('button',{name:'Pause timers',exact:true}).click();
    await phone.getByRole('button',{name:'Resume timers',exact:true}).click();
    const editor=host.frames().find(frame=>frame.url().includes('/presentationeditor/'));
    await editor.locator('body').press('Escape');
    await phone.getByText('Waiting for the slideshow to start.',{exact:true}).waitFor();
    await host.getByRole('button',{name:'Remote connected',exact:true}).click();
    await host.getByRole('button',{name:'Stop remote',exact:true}).click();
    await phone.getByText('Scan a new pairing QR code from ToolHub.',{exact:true}).waitFor({timeout:12000});
    assert.deepEqual(errors,[]);
    console.log('Presentation QR, notes, previews, controls, timers, fullscreen and session closure verified in two browsers.');
  } finally {
    await Promise.all(browsers.map(browser=>browser.close()));
    if(server) {
      const exited=once(server,'exit');
      server.kill();
      await exited;
    }
  }
}
run().catch(error=>{console.error(error);process.exitCode=1;});
