# CX worker. Only derived measurements go to stdout. Audio stays in memory.
# LG ships Python 2.7 on webOS 5. The two short Node workers run after capture.
from __future__ import print_function
import sys
import socket,subprocess as sp,json,select,struct,math,time,os,ctypes
ts=(ctypes.c_long*2)()
def now():
 lib.clock_gettime(1,ts)
 return ts[0]+ts[1]*1e-9
def chirp(i):
 t=i/48000.
 return int(1500*math.sin(math.pi*t/.04)**2*math.sin(2*math.pi*(650*t+22500*t*t)))
raw=b''.join(struct.pack('<hh',chirp(i),chirp(i)) for i in range(1920))
ref=b''.join(raw[i:i+2] for i in range(0,len(raw),12))
base="luna://com.webos.service.voiceinput/"
import random
def make(kind):
 global track,events
 track='\0'*144000+raw+'\0'*40320
 events=[]
 def add(f,amp,dur,gap,ch='B'):
  global track
  events.append([(len(track)//192)-750,f,amp,dur,ch])
  rng=random.Random(7)
  a=[]
  for i in range(48*dur):
   x=math.sin(2*math.pi*f*i/48000.) if f else rng.uniform(-1,1)
   y=int(x*amp*min(1.,i/240.,(48*dur-1-i)/(240. if f else 24.)))
   a.append(struct.pack('<hh',y if ch!='R' else 0,y if ch!='L' else 0))
  track+=''.join(a)+'\0'*(gap*192)
 if kind=='timing':
  for i in range(8):track+=raw+'\0'*90240
 if kind=='sweep':
  fs=[80,125,200,315,500,800,1000,1600,2000,3000,4000,5000,6000,7000,7500]
  for f in fs+fs[::-1]:add(f,1100,150,40)
 if kind=='warm':
  for v in [800,800,800,800,200,400,800,1600,200,800]:add(1000,v,540,100)
 if kind=='sides':
  for f in [800,1600,3000]:
   for c in 'LRRL':add(f,1400,400,100,c)
 if kind=='decay':
  for j in range(4):add(0,1700,600,900)
 track+='\0'*96000

def trial(kind):
 s=mon=player=None
 p=sp.Popen(["luna-send","-i",base+"startStreaming",'{"deviceType":"remote","subscribe":true}'],stdout=sp.PIPE,stdin=sp.PIPE)
 try:
  if not select.select([p.stdout],[],[],2)[0]:raise Exception("no reply")
  r=json.loads(p.stdout.readline())
  if not r.get("socketPath"):raise Exception(r.get('errorText'))
  s=socket.socket(socket.AF_UNIX,socket.SOCK_STREAM)
  s.settimeout(2)
  s.connect(r['socketPath'])
  print("OPEN")
  mon=sp.Popen(['parec','-d','pcm_output.monitor','--raw','--rate=16000','--channels=2','--format=s16le','--latency-msec=15'],stdout=sp.PIPE)
  player=sp.Popen(['pacat','--playback','--rate=48000','--channels=2','--format=s16le','--latency-msec=80'],stdin=sp.PIPE)
  pid=os.fork()
  if not pid:
   try:player.stdin.write(track);player.stdin.close()
   finally:os._exit(0)
  player.stdin.close()
  start=now()
  streams=[s.fileno(),mon.stdout.fileno()]
  data=[[],[]];stamps=[[],[]];counts=[0,0]
  while now()-start<len(track)/192000.:
   for f in select.select(streams,[],[],.15)[0]:
    b=os.read(f,8192);t=now()-start
    if not b:raise Exception("interrupted")
    k=streams.index(f)
    data[k].append(b);counts[k]+=len(b)//2;stamps[k].append((counts[k],t*1000))
 finally:
  if s:
   s.close()
   sp.call(["luna-send","-n","1","-w","1500",base+"stopStreaming",'{"deviceType":"remote"}'],stdout=sp.PIPE)
  for proc in [p,mon,player]:
   if proc:
    if proc.poll() is None:proc.terminate()
    proc.wait()
  if player and 'pid' in locals():os.waitpid(pid,0)

 print('CLOSED')
 parts=[]
 for k in ([0,1] if kind in ('sides','timing') else [0]):
  if kind=='timing':
   refdata=''.join(data[k])
   if k:refdata=''.join(refdata[i:i+2] for i in xrange(0,len(refdata),4))
   timing="""var b=require('fs').readFileSync(0),a=new Int16Array(b.buffer,b.byteOffset,b.length/2),r=a.slice(0,640),x=a.slice(640),peaks=[],e=0;
  for(var j=0;j<640;j++)e+=r[j]*r[j];
  for(var i=7000;i+640<x.length;i++){
   var v=0;for(var j=0;j<640;j+=2)v+=x[i+j]*r[j];
   peaks.push([i,Math.abs(v)*2/e]);
  }
  var out=[];
  peaks.sort((a,b)=>b[1]-a[1]).some(function(z){if(out.every(o=>Math.abs(o[0]-z[0])>4800))out.push(z);return out.length>=9});
  console.log(JSON.stringify(out.sort((a,b)=>a[0]-b[0])))"""
   # The opening chirp precedes the next by 250 ms.
   timing=timing.replace('>4800','>3200')
   peaks=json.loads(sp.Popen(['node','-e',timing],stdin=sp.PIPE,stdout=sp.PIPE).communicate(ref+refdata)[0])
   rows=[]
   for i,v in peaks:
    z=i+640
    times=sorted(t-n/(32. if k else 16.) for n,t in stamps[k] if abs(n/(2 if k else 1)-z)<4000)
    rows.append([i/16.,round(v,3),round(times[len(times)//2]+z/16.,3)])
   parts.append(rows)
   continue
  js="""var b=require('fs').readFileSync(0),a=new Int16Array(b.buffer,b.byteOffset,b.length/2),r=a.slice(0,640),x=a.slice(640),events=EVENTS,channels=CHANNELS;
function calc(c){
 var m=[],e=0,best=0,pos=0;
 for(var i=c;i<x.length;i+=channels)m.push(x[i]);
 for(var j=0;j<640;j+=2)e+=r[j]*r[j]
 for(var i=7000;i<20500;i++){
 var v=0;for(var j=0;j<640;j+=2)v+=m[i+j]*r[j];
 if(Math.abs(v)>best){best=Math.abs(v);pos=i}
 }
 function rms(t,d,f){
 var n=d*16,s=0,u=0,w=0,k=2*Math.cos(Math.PI*f/8000);
 for(var i=0;i<n;i++){var z=m[pos+t*16+i];s+=z*z;var q=z+k*u-w;w=u;u=q}
 return +(f?Math.sqrt(2*(u*u+w*w-k*u*w))/n:Math.sqrt(s/n)).toFixed(2)}
 return [pos,+(best/e).toFixed(3),rms(-280,180,0),events.map(function(row){
 var t=row[0],f=row[1],d=row[3];
 if(!f)return [-200,-100,0,25,50,75,100,150,200,300,400,600,800].map(p=>rms(t+d+p,25,0))
 if(channels==2)return rms(t+80,150,f);
 if(d===540)return [rms(t+40,100,f),rms(t+210,100,f),rms(t+400,100,f)];
 return [rms(t+(d==150?30:120),d==150?100:200,f),rms(t+(d==150?30:120),d==150?100:200,f-40),rms(t+(d==150?30:120),d==150?100:200,f+40)]
 })]}
console.log(JSON.stringify(channels==2?[calc(0),calc(1)]:calc(0)))""".replace('EVENTS',json.dumps(events)).replace('CHANNELS',str(k+1))
  out=sp.Popen(['node','-e',js],stdin=sp.PIPE,stdout=sp.PIPE).communicate(ref+''.join(data[k]))[0]
  parts.append(json.loads(out))
 return analyse(kind,parts)
import signal
def abort(sig,frm):
 signal.signal(sig,signal.SIG_IGN)
 raise SystemExit(2)

def db(value, reference):
    if min(value, reference) <= 0:
        raise ValueError('quiet')
    return round(20 * math.log10(value / reference), 2)

def median(values):
    values = sorted(values)
    mid = len(values) // 2
    return (values[mid] + values[(len(values)-1)//2]) / 2.

def heard(row):
    return row[0] > max(3, 3*max(row[1:]))

def analyse(name, parts):
    mic = parts[0]
    if name == 'timing':
        if any(len(x) != 9 or min(v[1] for v in x) < .04 for x in parts):
            raise ValueError('quiet')
        if any(abs(a[0]-b[0]-510) > 15 for a,b in zip(mic[2:],mic[1:])):
            raise ValueError('interrupted')
        gaps = [round(a[2]-b[2],2) for a,b in zip(mic,parts[1])]
        return dict(values=gaps, value=round(median(gaps),1))
    if mic[1] < .04:
        raise ValueError('quiet')
    rows = mic[3]
    if any(None in row for row in rows):
        raise ValueError('interrupted')
    if name == 'sweep':
        pairs = list(zip(rows[:15], rows[::-1]))
        levels = [(a[0]+b[0])/2. for a,b in pairs]
        return dict(values=[db(max(.01,x),max(levels)) for x in levels],
                    value=sum(heard(a) and heard(b) for a,b in pairs))
    if name == 'warm':
        levels = [r[1] for r in rows[4:]]
        return dict(values=[db(v,levels[0]) for v in levels], value=db(levels[3],levels[0]))
    if name == 'sides':
        channels = 'LRRL'*3
        digital = parts[1]
        for i,ch in enumerate(channels):
            if digital[int(ch=='R')][3][i]<10 or digital[int(ch=='L')][3][i]>5:
                raise ValueError('mixed')
        return dict(values=[round(v[0],1) for v in rows],
                    value=[sum(heard(v) for v,l in zip(rows,channels) if l==c) for c in 'LR'])
    decay = [round(median(db(r[i],r[1]) for r in rows),2) for i in range(2,13)]
    return dict(values=decay, value=round(decay[3],1))

def run(name):
    if name not in ('sweep','warm','sides','decay','timing'):
        raise ValueError('invalid')
    if sp.call(['systemctl','is-active','--quiet','voiceinput']):
        raise ValueError('disabled')
    if sp.check_output(['pactl','list','short','sink-inputs']).strip():
        raise ValueError('occupied')
    for pid in sp.Popen(['pidof','luna-send'],stdout=sp.PIPE).communicate()[0].split():
        try:
            if 'voiceinput/startStreaming' in open('/proc/%s/cmdline'%pid).read():
                raise ValueError('occupied')
        except IOError:
            pass
    make(name)
    for attempt in range(12):
        try:
            return trial(name)
        except Exception as ex:
            if 'find voice device' not in str(ex):
                raise
            time.sleep(.4)
    raise ValueError('wake')

def main(name, measure):
    try:
        # measure writes OPEN and CLOSED. Finish it before writing any result
        # prefix, otherwise Python 2 sends "RESULT OPEN" to the server.
        result = json.dumps(measure(name), allow_nan=False)
        print('RESULT ' + result)
        return 0
    except Exception as error:
        reason = str(error)
        print(reason if reason in ('wake','disabled','occupied','interrupted','quiet','mixed') else 'failed')
        return 1

if __name__ == '__main__':
    lib=ctypes.CDLL('libc.so.6')
    signal.signal(signal.SIGHUP,abort)
    signal.signal(signal.SIGTERM,abort)
    sys.exit(main(sys.argv[1], run))
