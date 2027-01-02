#!/usr/bin/env python3
"""
Draws the HDR10 test cards (server/assets/testcards/hdr-*) as raw 10-bit P010
frames, PQ in limited range, for encode-hdr.swift:

    cd scripts/testcards
    python3 draw-hdr.py
    swiftc -O encode-hdr.swift -o encode-hdr
    for f in hdr-*.p010; do ./encode-hdr $f ${f%.p010}.mp4 1920 1080 300 30 0.95 30 10000; done

The last number is the brightest level named in the video's HDR10 metadata, in
nits. It is 10,000 as the cards' white is, so a TV maps that white to the most
it can show.
"""
import sys,math
W,H=1920,1080
def pq(n):
    m1,m2,c1,c2,c3=2610/16384,2523/4096*128,3424/4096,2413/4096*32,2392/4096*32; y=(n/10000)**m1
    return ((c1+c2*y)/(1+c3*y))**m2
def code(n): return round(64+876*pq(n))
def w10(c): return (c<<6).to_bytes(2,'little')
def save(name,rects):
    rows=[]; base=w10(64)*W
    f=open(name,'wb'); last=None
    for y in range(H):
        hit=[r for r in rects if r[1]<=y<r[1]+r[3]]; key=tuple(hit)
        if key!=last:
            row=bytearray(base)
            for x,_,w,_,c in hit: row[x*2:(x+w)*2]=w10(c)*w
            last=key
        f.write(row)
    f.write(w10(512)*W*(H//2)); f.close()
for p in (1,2,5,10,25,50,100):
    k=math.sqrt(p/100); w=round(W*k/2)*2; h=round(H*k/2)*2
    save('hdr-%d.p010'%p,[((W-w)//4*2,(H-h)//4*2,w,h,940)])
N=[400,600,800,1000,1500,2000,4000,10000]; w,g=150,40; x0=(W-8*w-7*g)//2
save('hdr-steps.p010',[(x0+i*(w+g),290,w,460,code(n)) for i,n in enumerate(N)])
