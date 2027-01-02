#!/usr/bin/env python3
"""
Draws the picture test cards (server/assets/testcards) in exact video levels,
8-bit BT.709 limited range, as raw NV12 frames for encode.swift:

    cd scripts/testcards
    python3 draw.py black white colour grey sharpness
    swiftc -O encode.swift -o encode
    ./encode black.nv12 black.mp4 1920 1080 300 30 0.95 30

The last two numbers are the quality and the frames between key frames. A C2
and a B8 showed a grey, broken picture at quality 1.0, and the right one at
0.95, which keeps every level below exact (read back by decoding the files).
"""
import math, sys

class Pic:
    def __init__(s,w=1920,h=1080,y=16,cb=128,cr=128):
        s.w,s.h=w,h; s.Y=[bytearray([y])*w for _ in range(h)]; s.C=[bytearray([cb,cr])*(w//2) for _ in range(h//2)]
    def rect(s,x,y,w,h,c):
        Y,cb,cr=c if isinstance(c,tuple) else (c,128,128)
        for j in range(y,y+h): s.Y[j][x:x+w]=bytes([Y])*w
        for j in range(y//2,(y+h+1)//2): s.C[j][x//2*2:x//2*2+(w+1)//2*2]=bytes([cb,cr])*((w+1)//2)
    def save(s,p):
        with open(p,'wb') as f:
            for r in s.Y: f.write(r)
            for r in s.C: f.write(r)
def ycc(r,g,b):
    # R'G'B' 0 to 1 to limited range codes.
    y=.2126*r+.7152*g+.0722*b
    return (round(16+219*y),round(128+224*(b-y)/1.8556),round(128+224*(r-y)/1.5748))

W,H=1920,1080
def black():
    p=Pic()                                   # 16, video black
    codes=[17,18,19,20,22,24,27,31]; w=150; g=40; x0=(W-8*w-7*g)//2
    for i,c in enumerate(codes): p.rect(x0+i*(w+g),290,w,460,c)
    return p
def white():
    p=Pic(); codes=[232,229,226,222,217,211,204,196]; w=90; g=30; bw=8*w+9*g+60; x0=(W-bw)//2
    p.rect(x0,290,bw,460,235)
    for i,c in enumerate(codes): p.rect(x0+45+g+i*(w+g)-15,350,w,340,c)
    return p
def colour():
    p=Pic(); bars=[(1,1,1),(1,1,0),(0,1,1),(0,1,0),(1,0,1),(1,0,0),(0,0,1)]; w=220; x0=(W-7*w)//2
    for i,c in enumerate(bars): p.rect(x0+i*w,150,w,420,ycc(*[.75*v for v in c]))
    skin=[(244,208,177),(231,180,143),(210,158,124),(180,128,97),(134,86,67),(87,50,41)]; w=240; g=20; x0=(W-7*220)//2
    for i,c in enumerate(skin): p.rect(x0+i*(w+g),600,w,250,ycc(*[v/255 for v in c]))
    return p
def grey():
    p=Pic(); w=140; x0=(W-11*w)//2
    for i in range(11): p.rect(x0+i*w,170,w,330,round(16+219*i/10))
    for x in range(1540): p.rect(x0+x,530,1,330,round(235-219*x/1539))
    return p
def sharpness():
    p=Pic(y=126); d,l=40,212
    # Thin lines, 1 to 6 pixels wide, dark and light, upright and level.
    for k,c in enumerate((d,l)):
        x=190+k*1000
        for i,n in enumerate((1,2,3,4,6)):
            p.rect(x+i*110,180,n,300,c); p.rect(x,600+i*62,540,n,c)
    # Discs in the middle, one dark and one light, with edges smoothed so that only the TV adds an outline.
    for cy,c in ((370,d),(710,l)):
        for y in range(cy-131,cy+131):
            for x in range(829,1091):
                q=math.hypot(x+.5-960,y+.5-cy); k=max(0,min(1,130.5-q))*(1-max(0,min(1,60.5-q)))
                if k: p.Y[y][x]=round(126+(c-126)*k)
    return p
for n in sys.argv[1:]: globals()[n]().save(n+'.nv12')
