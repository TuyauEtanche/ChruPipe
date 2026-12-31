# Polls the engine's own "now playing" (D-Bus MPRIS): the element it picked and that element's state
import sys,time,json
from gi.repository import Gio,GLib
b=Gio.bus_get_sync(Gio.BusType.SESSION,None)
def call(n,p,i,m,a): return b.call_sync(n,p,i,m,a,None,0,300,None).unpack()
last=None;t0=time.time();out=open(sys.argv[1],'w',buffering=1);end=t0+float(sys.argv[2])
while time.time()<end:
    try:
        names=[n for n in call('org.freedesktop.DBus','/org/freedesktop/DBus','org.freedesktop.DBus','ListNames',None)[0] if n.startswith('org.mpris')]
        rows=[]
        for n in names:
            try:
                g=call(n,'/org/mpris/MediaPlayer2','org.freedesktop.DBus.Properties','GetAll',GLib.Variant('(s)',('org.mpris.MediaPlayer2.Player',)))[0]
                rows.append([g.get('PlaybackStatus'),round(g.get('Position',0)/1e6,1),(g.get('Metadata')or{}).get('xesam:title')])
            except Exception as e: rows.append(['ERR',0,str(e)[:60]])
        out.write(json.dumps([round(time.time()*1000),rows])+'\n')
    except Exception as e: out.write(json.dumps([round(time.time()*1000),str(e)[:80]])+'\n')
    time.sleep(0.1)
