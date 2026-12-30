# usage: drive.py <site dir> <port> <scenario.json> <out prefix> <media dir>
# A plain (not private) WebKit window: WebDriver and Playwright windows are private and publish no "now playing".
import sys,os,json,time,subprocess,tempfile,gi
gi.require_version('Gtk','3.0');gi.require_version('WebKit2','4.1')
from gi.repository import Gtk,GLib,WebKit2
site,port,scenario,out,media=sys.argv[1:6]
here=os.path.dirname(os.path.abspath(__file__))
steps=json.load(open(scenario))['steps']
total=sum(s['ms'] for s in steps)/1000+8
kids=[subprocess.Popen(['node',f'{here}/server.mjs',site,port,media]),
      subprocess.Popen([sys.executable,f'{here}/mpris.py',out+'.mpris',str(total)])]
time.sleep(.7);d=tempfile.mkdtemp()
ctx=WebKit2.WebContext.new_with_website_data_manager(WebKit2.WebsiteDataManager(base_data_directory=d,base_cache_directory=d))
view=WebKit2.WebView.new_with_context(ctx);win=Gtk.Window();win.set_default_size(420,860);win.add(view);win.show_all()
view.load_uri(f'http://127.0.0.1:{port}'+steps[0]['open'])
def run(js,cb=None):
    def done(o,r):
        try:
            x=o.evaluate_javascript_finish(r)
            if cb: cb(x.to_string())
        except Exception as e:
            print('js',str(e)[:200],js[:80])
            if cb: cb('')
    view.evaluate_javascript(js,-1,None,None,None,done)
def finish(s):
    open(out+'.trace','w').write(s);Gtk.main_quit()
def step(i):
    if i==len(steps): run("JSON.stringify({T:__T,S:__S})",finish);return False
    s=steps[i]
    run((f"__log({json.dumps('#### '+s['name'])});" if s.get('name') else '')+s.get('js','')+';0');GLib.timeout_add(s['ms'],step,i+1);return False
GLib.timeout_add(steps[0]['ms'],step,1);GLib.timeout_add(int(total*1000),Gtk.main_quit)
try:Gtk.main()
finally:[k.kill() for k in kids]
