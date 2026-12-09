/*
 * VinDecoFX, shared decoration preview/effect runtime.
 *
 * Real noise-driven WebGL fragment shaders that render in two modes from the
 * SAME source (uShape uniform):
 *   - uShape 0  → full-viewport plane  (page / hero / shop-card backgrounds)
 *   - uShape 1  → a genuine lit 3D ball (the purchase-popup orb), built with an
 *                 analytic ray-sphere + diffuse/specular/fresnel lighting and a
 *                 slow surface rotation. The decoration effect is the ball's skin.
 *
 * Each effect is authored as `vec4 fxColor(vec2 uv)`; a shared tail wraps it for
 * both modes, so adding a decoration = one fxColor() + a palette entry.
 *
 * Effects: galaxy / aurora / ember / ocean / holo / grid (vanilla WebGL, no deps).
 * "fall" ("Fall's Coming") = retro pixel-art DOM leaves, not a shader.
 *
 * Used by:
 *   - the currency shop cards + live hero preview (mountIn / disposeIn)
 *   - the purchase-popup 3D orb (mountIn with data-shape="sphere")
 *   - the site-wide Theme Mode background (setGlobal), driven by runtime.js
 *
 * Loaded NON-deferred in <head> so it exists before the currency page's inline
 * script and before the deferred shell runtime.js.
 */
(function () {
    "use strict";
    if (window.VinDecoFX) return;

    var reduceMotion =
        window.matchMedia &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    var VS = "attribute vec2 p; void main(){ gl_Position = vec4(p,0.0,1.0); }";

    var HEAD =
        "precision highp float; uniform float uTime; uniform vec2 uRes; uniform vec3 uA; uniform vec3 uB; uniform float uShape;";

    var NOISE =
        " float hash21(vec2 p){ p=fract(p*vec2(123.34,345.45)); p+=dot(p,p+34.345); return fract(p.x*p.y); }" +
        " float vnoise(vec2 x){ vec2 i=floor(x); vec2 f=fract(x); vec2 u=f*f*(3.0-2.0*f); float a=hash21(i); float b=hash21(i+vec2(1.0,0.0)); float c=hash21(i+vec2(0.0,1.0)); float d=hash21(i+vec2(1.0,1.0)); return mix(mix(a,b,u.x),mix(c,d,u.x),u.y); }" +
        " float fbm(vec2 x){ float v=0.0; float a=0.5; for(int i=0;i<5;i++){ v+=a*vnoise(x); x=x*2.0; a=a*0.5; } return v; } ";

    /* Shared tail: lights fxColor onto a 3D ball when uShape==1, else fills the
       plane. The ball rotates slowly and is shaded with a fixed key light. */
    var TAIL =
        " vec3 vfxLight(vec3 n, vec3 base){ vec3 L=normalize(vec3(-0.42,0.55,0.72)); float df=clamp(dot(n,L)*0.5+0.58,0.0,1.0); vec3 H=normalize(L+vec3(0.0,0.0,1.0)); float sp=pow(max(dot(n,H),0.0),48.0); float fr=pow(1.0-max(n.z,0.0),2.7); return base*df + vec3(1.0)*sp*0.7 + base*fr*0.6; }" +
        " void main(){ if(uShape<0.5){ gl_FragColor=fxColor(gl_FragCoord.xy/uRes.xy); return; } vec2 q=(gl_FragCoord.xy-0.5*uRes)/(0.5*min(uRes.x,uRes.y)); float r=length(q); if(r>1.06){ gl_FragColor=vec4(0.0); return; } float rc=min(r,1.0); float z=sqrt(max(0.0,1.0-rc*rc)); vec3 n=normalize(vec3(q,z)); float a=uTime*0.26; vec3 rn=vec3(n.x*cos(a)+n.z*sin(a), n.y, -n.x*sin(a)+n.z*cos(a)); vec2 suv=vec2(atan(rn.x,rn.z)*0.159155+0.5, rn.y*0.5+0.5); vec4 e=fxColor(suv); vec3 lit=vfxLight(n, e.rgb); float al=smoothstep(1.04,0.965,r); gl_FragColor=vec4(lit, al); } ";

    var AURORA_FN =
        " const float TAU=6.28318;" +
        " vec3 ghash(vec3 p){ p=vec3(dot(p,vec3(127.1,311.7,234.6)),dot(p,vec3(269.5,183.3,198.3)),dot(p,vec3(169.5,283.3,156.9))); vec3 h=fract(sin(p)*43758.5453123); float phi=acos(2.0*h.x-1.0); float th=TAU*h.y; return vec3(cos(th)*sin(phi),sin(th)*cos(phi),cos(phi)); }" +
        " float qs(float t){ float t2=t*t; float t3=t*t2; return 6.0*t3*t2-15.0*t2*t2+10.0*t3; }" +
        " vec3 cg(float t,vec3 a,vec3 b,vec3 c,vec3 d){ return a+b*cos(TAU*(c*t+d)); }" +
        " float pn(float amp,float freq,float px,float py,float pz){ float x=px*freq; float y=py*freq; float fx=floor(x); float fy=floor(y); float fz=floor(pz); float cx=ceil(x); float cy=ceil(y); float cz=ceil(pz); vec3 g000=ghash(vec3(fx,fy,fz)); vec3 g100=ghash(vec3(cx,fy,fz)); vec3 g010=ghash(vec3(fx,cy,fz)); vec3 g110=ghash(vec3(cx,cy,fz)); vec3 g001=ghash(vec3(fx,fy,cz)); vec3 g101=ghash(vec3(cx,fy,cz)); vec3 g011=ghash(vec3(fx,cy,cz)); vec3 g111=ghash(vec3(cx,cy,cz)); float d000=dot(g000,vec3(x-fx,y-fy,pz-fz)); float d100=dot(g100,vec3(x-cx,y-fy,pz-fz)); float d010=dot(g010,vec3(x-fx,y-cy,pz-fz)); float d110=dot(g110,vec3(x-cx,y-cy,pz-fz)); float d001=dot(g001,vec3(x-fx,y-fy,pz-cz)); float d101=dot(g101,vec3(x-cx,y-fy,pz-cz)); float d011=dot(g011,vec3(x-fx,y-cy,pz-cz)); float d111=dot(g111,vec3(x-cx,y-cy,pz-cz)); float sx=qs(x-fx); float sy=qs(y-fy); float sz=qs(pz-fz); float lx00=mix(d000,d100,sx); float lx10=mix(d010,d110,sx); float lx01=mix(d001,d101,sx); float lx11=mix(d011,d111,sx); float ly0=mix(lx00,lx10,sy); float ly1=mix(lx01,lx11,sy); return amp*mix(ly0,ly1,sz); }" +
        " float gAur(vec2 uv,float t,float bh){ float n=0.0; float freq=2.5; float amp=1.0; vec2 sp=uv*1.5; for(int i=0;i<3;i++){ n+=pn(amp,freq,sp.x,sp.y,t); amp=amp*0.45; freq=freq*2.0; } float yb=uv.y*10.0-bh*10.0; return 0.3*max(exp(1.1*(1.0-1.1*abs(n+yb))),0.0); }" +
        " vec4 fxColor(vec2 uv){ float t=0.22*uTime; vec3 col=vec3(0.0); col=col+0.99*gAur(uv,t,0.42)*cg(uv.x+uTime*0.1,vec3(0.5),vec3(0.5),vec3(1.0),vec3(0.3,0.2,0.2))*uA; col=col+0.99*gAur(uv,t+0.6,0.58)*cg(uv.x+uTime*0.05,vec3(0.5),vec3(0.5),vec3(2.0,1.0,0.0),vec3(0.5,0.2,0.25))*uB; col=col*1.25; float a=clamp(length(col),0.0,1.0); return vec4(col,a); }";

    /* Galaxy, an actual rotating spiral galaxy: logarithmic arms swept by a
       differential spin, a hot blown-out core, dust lanes, halo bloom and a
       parallax starfield. */
    var GALAXY_FN =
        " vec4 fxColor(vec2 uv){ float asp=uRes.x/uRes.y; vec2 p=uv-0.5; p.x=p.x*asp; float r=length(p); float ang=atan(p.y,p.x); float t=uTime*0.05; float tw=ang + r*7.0 - t*2.4; float arms=cos(tw*2.0)*0.5+0.5; arms=pow(arms,2.4); float disk=exp(-r*3.6); float dust=fbm(p*5.0+vec2(tw*0.4,t)); float dens=clamp(arms*disk*1.7 + disk*0.32, 0.0, 1.0); dens=dens*(0.5+0.75*dust); vec3 col=mix(vec3(0.008,0.006,0.024), uB, dens); col=mix(col, uA, pow(arms*disk,1.3)); float core=exp(-r*r*46.0); col=col+vec3(1.0,0.96,1.0)*core*1.5; col=col+uA*exp(-r*8.5)*0.55; float stars=0.0; for(int i=0;i<3;i++){ float fi=float(i); float sc=82.0+fi*58.0; vec2 gp=uv*sc; vec2 id=floor(gp); vec2 f=fract(gp); float h=hash21(id+fi*17.0); float on=step(0.965,h); float d=length(f-0.5); float tw2=0.55+0.45*sin(uTime*2.5+h*40.0); stars=stars+on*smoothstep(0.13,0.0,d)*tw2; } col=col+vec3(0.9,0.95,1.0)*stars; col=pow(max(col,vec3(0.0)),vec3(0.9)); return vec4(col,1.0); }";

    /* Ember, flames lick up from a molten base; above them, grey smoke rises
       and lingers/pools across the top of the frame. */
    var EMBER_FN =
        " vec3 firePal(float t){ t=clamp(t,0.0,1.0); vec3 c=mix(vec3(0.0,0.0,0.0),vec3(0.55,0.04,0.0),smoothstep(0.0,0.28,t)); c=mix(c,vec3(1.0,0.32,0.0),smoothstep(0.22,0.52,t)); c=mix(c,vec3(1.0,0.78,0.18),smoothstep(0.5,0.78,t)); c=mix(c,vec3(1.0,1.0,0.86),smoothstep(0.76,1.0,t)); return c; }" +
        " vec4 fxColor(vec2 uv){ float asp=uRes.x/uRes.y; vec2 p=vec2(uv.x*asp,uv.y); float t=uTime*1.1; float w=fbm(vec2(p.x*3.0,p.y*2.2-t)); float n=fbm(vec2(p.x*3.5+w*0.7,p.y*2.6-t*1.3)); float base=uv.y; float flame=n-base*1.2; float cx=abs(uv.x-0.5); float env=1.0-smoothstep(0.32,0.5,cx); flame=flame*env; flame=clamp(flame*2.3,0.0,1.0); float inten=flame*smoothstep(1.02,0.04,base); vec3 col=firePal(inten); float a=smoothstep(0.05,0.22,inten);" +
        " float st=uTime*0.5; float sm=fbm(vec2(p.x*2.4 + sin(uv.y*3.0+st)*0.4, uv.y*1.7 - st)); float smokeMask=smoothstep(0.32,1.0,uv.y)*smoothstep(0.34,0.82,sm)*(0.6+0.4*env); float pool=smoothstep(0.7,1.0,uv.y)*0.5; smokeMask=clamp(smokeMask+pool*smoothstep(0.4,0.8,sm),0.0,1.0); vec3 smokeCol=mix(vec3(0.14,0.13,0.14), vec3(0.28,0.22,0.2), inten); col=mix(col, smokeCol, smokeMask*0.78); a=max(a, smokeMask*0.55);" +
        " return vec4(col,a); }";

    /* Deep Ocean, depth gradient, shimmering caustics, godrays from the surface,
       and slow rising bubbles. uA = shallow/light, uB = deep water. */
    var OCEAN_FN =
        " vec4 fxColor(vec2 uv){ float t=uTime; float depth=clamp(1.0-uv.y,0.0,1.0); vec3 col=mix(uB*0.55, vec3(0.01,0.03,0.07), depth); col=mix(uA*0.65, col, smoothstep(0.0,0.5,depth));" +
        " vec2 cp=uv*vec2(3.2,2.3); float c1=fbm(cp+vec2(t*0.16,t*0.11)); float c2=fbm(cp*1.7-vec2(t*0.13,t*0.19)); float caus=abs(c1-c2); caus=pow(1.0-clamp(caus*2.3,0.0,1.0),3.2); float cw=smoothstep(1.0,0.12,depth); col=col+uA*caus*cw*0.95;" +
        " float ray=fbm(vec2(uv.x*4.0, t*0.22)); float rays=pow(clamp(ray,0.0,1.0),2.2)*smoothstep(0.92,0.0,uv.y); col=col+uA*rays*0.38;" +
        " float bub=0.0; for(int i=0;i<3;i++){ float fi=float(i); float sc=20.0+fi*15.0; vec2 gp=vec2(uv.x*sc, (uv.y - t*(0.05+fi*0.022))*sc); vec2 id=floor(gp); vec2 f=fract(gp)-0.5; float h=hash21(id+fi*23.0); float on=step(0.93,h); float d=length(f); bub=bub+on*smoothstep(0.17,0.04,d); } col=col+vec3(0.72,0.92,1.0)*bub*0.55;" +
        " col=pow(max(col,vec3(0.0)),vec3(0.95)); float a=clamp(length(col)+0.22,0.0,1.0); return vec4(col,a); }";

    /* Holographic, iridescent prism sweep (rainbow off the angle/radius). */
    var HOLO_FN =
        " vec4 fxColor(vec2 uv){ float t=uTime*0.3; vec2 p=uv-0.5; float ang=atan(p.y,p.x); float rad=length(p); float band=fbm(uv*3.0+vec2(t,t*0.5)); float h=fract(ang*0.159+rad*1.6 - t*0.4 + band*0.5); vec3 col=0.5+0.5*cos(6.2831*(vec3(0.0,0.33,0.67)+h)); col=mix(col, uA, 0.25); col=mix(col, uB, 0.12+0.12*sin(t+rad*6.0)); float sheen=pow(clamp(1.0-rad*1.2,0.0,1.0),1.5); col=col*(0.55+0.7*sheen); float a=clamp(length(col)*0.85,0.0,1.0); return vec4(col,a); }";

    /* Grid, animated tracer/circuit grid with a sweeping scan beam and pulsing
       nodes. Mono-accent (uA from data-accent), so collections read distinct. */
    var GRID_FN =
        " vec4 fxColor(vec2 uv){ float t=uTime; vec2 g=uv*vec2(14.0,9.0); vec2 f=abs(fract(g)-0.5); float lines=smoothstep(0.03,0.0,min(f.x,f.y)); vec3 col=uB*0.18; col=col+uA*lines*0.45;" +
        " float scanY=fract(t*0.12); float d=uv.y-scanY; float beam=smoothstep(0.045,0.0,abs(d)); float trail=clamp(d,0.0,1.0); beam=beam+smoothstep(0.22,0.0,trail)*step(0.0,d)*0.35; col=col+uA*beam*0.7;" +
        " vec2 id=floor(g); vec2 c=fract(g)-0.5; float h=hash21(id); float pulse=0.5+0.5*sin(t*2.0+h*30.0); float node=smoothstep(0.18,0.0,length(c))*pulse*step(0.68,h); col=col+uA*node;" +
        " float a=clamp(length(col)+0.16,0.0,1.0); return vec4(col,a); }";

    /* Terminal, a live phosphor CRT: rows of glyphs type themselves out left to
       right (each row at its own pace) with a blinking caret at the head, the
       whole screen slowly scrolling up, under scanlines, flicker and a vignette.
       Reads as "the website is a terminal". uA = phosphor colour. */
    var TERMINAL_FN =
        " vec4 fxColor(vec2 uv){ float t=uTime; float cols=56.0; float rows=32.0; float scroll=t*1.4; vec2 cell=vec2(uv.x*cols, uv.y*rows+scroll); vec2 id=floor(cell); vec2 f=fract(cell); float fill=0.42+0.55*hash21(vec2(id.y,3.0)); float lineLen=floor(cols*fill); float gap=step(0.86, hash21(vec2(id.x*0.7+floor(id.y*0.5), id.y))); float glyph=step(0.26, hash21(id*1.3))*(1.0-gap); float charMask=step(0.08,f.x)*step(f.x,0.84)*step(0.12,f.y)*step(f.y,0.88); float isText=step(id.x, lineLen); float on=isText*glyph*charMask; float caretPhase=fract(t*1.4 + hash21(vec2(id.y,9.0))); float caret=step(abs(id.x-lineLen),0.5)*charMask*step(0.45,caretPhase); float lum=on*0.7+caret*1.05; vec3 col=uA*lum; float scan=0.5+0.5*sin(uv.y*rows*6.2831); col=col*(0.84+0.16*scan); col=col*(0.95+0.05*sin(t*30.0)); float vig=smoothstep(1.7,0.08,length(uv-0.5)); col=col*vig; col=col+uA*0.05; float a=clamp(lum+0.2,0.0,1.0); return vec4(col,a); }";

    /* Storm, a living thunderstorm: rolling fbm cloud decks drifting across a
       slate sky, driving diagonal rain, and periodic lightning. Each strike is
       a jagged noise-displaced bolt with a branch, flickering 2-3 times while
       the whole cloud deck lights up, then fading. uA = flash, uB = clouds. */
    var STORM_FN =
        " vec4 fxColor(vec2 uv){ float t=uTime;" +
        " vec2 cuv=vec2(uv.x*2.4 + t*0.045, uv.y*1.9); float cl=fbm(cuv); float cl2=fbm(cuv*2.1+vec2(t*0.028,7.3)); float cloud=clamp(cl*0.8+cl2*0.5,0.0,1.0); cloud=cloud*(0.35+0.75*uv.y);" +
        " vec3 col=mix(vec3(0.012,0.016,0.03), uB*0.6, cloud);" +
        " float period=3.4; float cyc=floor(t/period); float ph=fract(t/period); float seed=hash21(vec2(cyc,3.7)); float strike=step(seed,0.86);" +
        " float flick=(0.55+0.45*sin(ph*150.0+seed*40.0))*step(ph,0.20); float flash=exp(-ph*9.0)*strike;" +
        " float bx=0.16+seed*0.68; float wob=(vnoise(vec2(uv.y*7.5, cyc*13.1))-0.5)*0.2*(1.0-uv.y*0.5);" +
        " float d=abs(uv.x-(bx+wob)); float bolt=smoothstep(0.011,0.0,d)*step(ph,0.16)*strike*(1.0-smoothstep(0.9,1.0,uv.y));" +
        " float d2=abs(uv.x-(bx+wob*2.3+0.16*(0.62-uv.y))); float branch=smoothstep(0.006,0.0,d2)*step(ph,0.11)*strike*step(uv.y,0.62)*0.6;" +
        " col=col+uA*(bolt+branch)*1.5; col=col+uA*flash*flick*(0.22+0.5*cloud);" +
        " vec2 rp=vec2(uv.x+uv.y*0.28, uv.y); float colId=floor(rp.x*64.0); float rOn=step(0.42,hash21(vec2(colId,11.0))); float speed=1.5+hash21(vec2(colId,2.0)); float ry=fract(rp.y*1.25 + t*speed + hash21(vec2(colId,7.0))); float streak=smoothstep(0.42,0.0,ry)*smoothstep(0.5,0.1,abs(fract(rp.x*64.0)-0.5));" +
        " col=col+mix(uB,uA,0.55)*streak*rOn*0.30;" +
        " float a=clamp(length(col)+0.3,0.0,1.0); return vec4(col,a); }";

    /* Synthwave, a retrowave horizon: banded chrome sun sinking into an
       endless perspective grid that races toward the viewer, magenta/cyan neon
       with a glowing horizon line. uA = neon pink, uB = cyan. */
    var SYNTHWAVE_FN =
        " vec4 fxColor(vec2 uv){ float t=uTime; float hz=0.46; float asp=uRes.x/uRes.y; vec3 col;" +
        " if(uv.y>hz){ float sy=(uv.y-hz)/(1.0-hz); col=mix(vec3(0.17,0.03,0.22), vec3(0.03,0.01,0.09), sy);" +
        " vec2 sp=vec2((uv.x-0.5)*asp, (uv.y-hz)*1.12); float sd=length(sp); float sun=smoothstep(0.33,0.318,sd);" +
        " float bands=step(0.42, fract((uv.y-hz)*24.0 - t*0.55)); float cut=mix(bands,1.0,smoothstep(0.13,0.24,uv.y-hz));" +
        " vec3 sunCol=mix(vec3(1.0,0.82,0.35), uA, clamp((uv.y-hz)*3.4,0.0,1.0));" +
        " col=mix(col, sunCol, sun*cut); col=col+uA*exp(-sd*4.6)*0.22;" +
        " vec2 gp=uv*vec2(90.0,60.0); vec2 gid=floor(gp); float sh=hash21(gid); float star=step(0.987,sh)*smoothstep(0.35,0.0,length(fract(gp)-0.5))*(0.5+0.5*sin(t*2.0+sh*40.0))*sy; col=col+vec3(0.9,0.85,1.0)*star; }" +
        " else { float py=(hz-uv.y)/hz; float z=1.0/(py*1.7+0.04);" +
        " float gx=abs(fract((uv.x-0.5)*z*1.3+0.5)-0.5); float lx=smoothstep(0.05,0.0,gx);" +
        " float gy=abs(fract(z*0.85 - t*1.9)-0.5); float ly=smoothstep(0.07,0.0,gy);" +
        " col=vec3(0.05,0.012,0.1)*(1.0-py*0.35);" +
        " vec3 gcol=mix(uA,uB,clamp(py*1.2,0.0,1.0)); col=col+gcol*max(lx,ly)*(0.3+0.7*py); }" +
        " col=col+uA*exp(-abs(uv.y-hz)*34.0)*0.55;" +
        " float a=clamp(length(col)+0.32,0.0,1.0); return vec4(col,a); }";

    var FRAG = {
        aurora: HEAD + AURORA_FN + TAIL,
        galaxy: HEAD + NOISE + GALAXY_FN + TAIL,
        ember: HEAD + NOISE + EMBER_FN + TAIL,
        ocean: HEAD + NOISE + OCEAN_FN + TAIL,
        holo: HEAD + NOISE + HOLO_FN + TAIL,
        grid: HEAD + NOISE + GRID_FN + TAIL,
        terminal: HEAD + NOISE + TERMINAL_FN + TAIL,
        storm: HEAD + NOISE + STORM_FN + TAIL,
        synthwave: HEAD + NOISE + SYNTHWAVE_FN + TAIL
    };
    var SHADER_KINDS = {
        aurora: 1, galaxy: 1, ember: 1, ocean: 1, holo: 1, grid: 1, terminal: 1,
        storm: 1, synthwave: 1
    };
    var PALETTE = {
        aurora: { a: [0.36, 0.95, 0.78], b: [0.62, 0.45, 1.0] },
        galaxy: { a: [0.46, 0.26, 0.82], b: [0.22, 0.5, 0.95] },
        ember: { a: [1.0, 0.5, 0.15], b: [1.0, 0.8, 0.3] },
        ocean: { a: [0.24, 0.74, 0.86], b: [0.06, 0.26, 0.58] },
        holo: { a: [0.56, 0.96, 1.0], b: [0.73, 0.58, 1.0] },
        grid: { a: [0.62, 0.86, 1.0], b: [0.1, 0.16, 0.3] },
        terminal: { a: [0.49, 1.0, 0.71], b: [0.0, 0.2, 0.1] },
        storm: { a: [0.78, 0.88, 1.0], b: [0.3, 0.38, 0.52] },
        synthwave: { a: [1.0, 0.42, 0.8], b: [0.34, 0.94, 1.0] }
    };

    function hexToRgb(hex) {
        if (!hex) return null;
        var h = String(hex).replace("#", "").trim();
        if (h.length === 3) {
            h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
        }
        if (h.length < 6) return null;
        var r = parseInt(h.slice(0, 2), 16);
        var g = parseInt(h.slice(2, 4), 16);
        var b = parseInt(h.slice(4, 6), 16);
        if (isNaN(r) || isNaN(g) || isNaN(b)) return null;
        return [r / 255, g / 255, b / 255];
    }

    var instances = [];

    /* --- perf guards -------------------------------------------------------
       MAX_EAGER , canvases beyond this mount lazily (when they scroll into
                    view) instead of all at once (the shop renders ~12+).
       FRAME_MS  , skip-frame throttle: ambient effects render at ~30fps
                    instead of the display rate (halves fragment work at 60Hz).
       RESIZE_EVERY, without ResizeObserver, re-check the canvas size every N
                    rendered frames instead of every frame (clientWidth reads
                    can force layout). */
    var MAX_EAGER = 16;
    var FRAME_MS = 30;
    var RESIZE_EVERY = 30;

    var hasRO = typeof window.ResizeObserver === "function";
    var hasIO = typeof window.IntersectionObserver === "function";

    function startLoop(inst) {
        if (reduceMotion || document.hidden) return;
        if (inst.running || inst.visible === false) return;
        inst.needsResize = true;
        inst.running = true;
        inst.raf = requestAnimationFrame(inst.frame);
    }

    function stopLoop(inst) {
        if (inst.raf) cancelAnimationFrame(inst.raf);
        inst.raf = 0;
        inst.running = false;
    }

    /* Pause the rAF loop of card canvases that scroll out of view, resume when
       they come back. The global background is never observed, it always
       covers the viewport. */
    var visObserver = hasIO
        ? new IntersectionObserver(
              function (entries) {
                  for (var i = 0; i < entries.length; i++) {
                      var inst = entries[i].target.__fxInst;
                      if (!inst) continue;
                      if (entries[i].isIntersecting) {
                          inst.visible = true;
                          startLoop(inst);
                      } else {
                          inst.visible = false;
                          stopLoop(inst);
                      }
                  }
              },
              { rootMargin: "96px 0px" }
          )
        : null;

    /* Push size changes instead of polling layout every frame. Under reduced
       motion (no loop) a resize repaints the single static frame. */
    var sizeObserver = hasRO
        ? new ResizeObserver(function (entries) {
              for (var i = 0; i < entries.length; i++) {
                  var inst = entries[i].target.__fxInst;
                  if (!inst) continue;
                  inst.needsResize = true;
                  if (reduceMotion && inst.redraw) inst.redraw();
              }
          })
        : null;

    /* Canvases beyond the eager cap wait here until they near the viewport. */
    var pendingLazy = [];
    var lazyObserver = hasIO
        ? new IntersectionObserver(
              function (entries) {
                  for (var i = 0; i < entries.length; i++) {
                      if (!entries[i].isIntersecting) continue;
                      var c = entries[i].target;
                      lazyObserver.unobserve(c);
                      unqueueLazy(c);
                      mount(c);
                  }
              },
              { rootMargin: "160px 0px" }
          )
        : null;

    function unqueueLazy(c) {
        var idx = pendingLazy.indexOf(c);
        if (idx !== -1) pendingLazy.splice(idx, 1);
    }

    function compile(gl, type, src) {
        var s = gl.createShader(type);
        gl.shaderSource(s, src);
        gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
            if (window.console) console.warn("VinDecoFX shader error", gl.getShaderInfoLog(s));
            gl.deleteShader(s);
            return null;
        }
        return s;
    }

    function disposeInst(inst) {
        stopLoop(inst);
        if (visObserver) visObserver.unobserve(inst.canvas);
        if (sizeObserver) sizeObserver.unobserve(inst.canvas);
        try {
            var ext = inst.gl.getExtension("WEBGL_lose_context");
            if (ext) ext.loseContext();
        } catch (e) {}
        inst.canvas.__fxInst = null;
        inst.canvas.__fxMounted = false;
    }

    function now() {
        return window.performance && performance.now ? performance.now() : Date.now();
    }

    function mount(canvas) {
        var kind = canvas.getAttribute("data-fx");
        var frag = FRAG[kind];
        if (!frag) return;
        var gl = null;
        try {
            gl =
                canvas.getContext("webgl", {
                    alpha: true,
                    premultipliedAlpha: false,
                    antialias: false,
                    depth: false,
                    stencil: false,
                    powerPreference: "low-power"
                }) || canvas.getContext("experimental-webgl");
        } catch (e) {
            gl = null;
        }
        if (!gl) {
            canvas.style.display = "none";
            return;
        }
        var vs = compile(gl, gl.VERTEX_SHADER, VS);
        var fs = compile(gl, gl.FRAGMENT_SHADER, frag);
        if (!vs || !fs) {
            canvas.style.display = "none";
            return;
        }
        var prog = gl.createProgram();
        gl.attachShader(prog, vs);
        gl.attachShader(prog, fs);
        gl.linkProgram(prog);
        if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
            canvas.style.display = "none";
            return;
        }
        gl.useProgram(prog);
        var quad = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, quad);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
        var loc = gl.getAttribLocation(prog, "p");
        gl.enableVertexAttribArray(loc);
        gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
        var uTime = gl.getUniformLocation(prog, "uTime");
        var uRes = gl.getUniformLocation(prog, "uRes");
        var uA = gl.getUniformLocation(prog, "uA");
        var uB = gl.getUniformLocation(prog, "uB");
        var uShape = gl.getUniformLocation(prog, "uShape");
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

        var sphere = canvas.getAttribute("data-shape") === "sphere";
        var pal = PALETTE[kind] || { a: [1, 1, 1], b: [1, 1, 1] };
        // Accent override (used by the mono-accent grid effect so themed packs
        // read in their own colour).
        var accAttr = canvas.getAttribute("data-accent");
        if (kind === "grid" && accAttr) {
            var rgb = hexToRgb(accAttr);
            if (rgb) pal = { a: rgb, b: [rgb[0] * 0.4, rgb[1] * 0.4, rgb[2] * 0.45] };
        }
        var isGlobal = canvas.getAttribute("data-global") === "1";
        var dprCap = parseFloat(canvas.getAttribute("data-dpr")) || 2;
        // The global background spans the full viewport: DPR 2 quadruples the
        // fragment work for an ambient blur-soft effect nobody pixel-peeps.
        if (isGlobal) dprCap = Math.min(dprCap, 1);
        var inst = {
            canvas: canvas,
            gl: gl,
            raf: 0,
            t0: now(),
            running: false,
            visible: true,
            needsResize: true,
            last: -1e9,
            tick: 0
        };
        var lastW = 0;
        var lastH = 0;
        function resize() {
            var dpr = Math.min(window.devicePixelRatio || 1, dprCap);
            var w = Math.max(1, Math.round(canvas.clientWidth * dpr));
            var h = Math.max(1, Math.round(canvas.clientHeight * dpr));
            if (w !== lastW || h !== lastH) {
                canvas.width = w;
                canvas.height = h;
                lastW = w;
                lastH = h;
                gl.viewport(0, 0, w, h);
            }
        }
        function render() {
            if (uTime) gl.uniform1f(uTime, (now() - inst.t0) / 1000);
            if (uRes) gl.uniform2f(uRes, canvas.width, canvas.height);
            if (uA) gl.uniform3fv(uA, pal.a);
            if (uB) gl.uniform3fv(uB, pal.b);
            if (uShape) gl.uniform1f(uShape, sphere ? 1.0 : 0.0);
            gl.clearColor(0, 0, 0, 0);
            gl.clear(gl.COLOR_BUFFER_BIT);
            gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        }
        function redraw() {
            resize();
            render();
        }
        function frame(ts) {
            if (reduceMotion || document.hidden || inst.visible === false) {
                inst.running = false;
                return;
            }
            if (typeof ts !== "number") ts = now();
            if (ts - inst.last >= FRAME_MS) {
                inst.last = ts;
                inst.tick++;
                if (inst.needsResize || (!hasRO && inst.tick % RESIZE_EVERY === 1)) {
                    inst.needsResize = false;
                    resize();
                }
                render();
            }
            inst.raf = requestAnimationFrame(frame);
            inst.running = true;
        }
        inst.frame = frame;
        inst.redraw = redraw;
        canvas.__fxInst = inst;
        instances.push(inst);
        if (sizeObserver) sizeObserver.observe(canvas);
        if (reduceMotion) {
            // Reduced motion: one static frame, no loop.
            redraw();
            return;
        }
        if (visObserver && !isGlobal) visObserver.observe(canvas);
        inst.running = true;
        inst.raf = requestAnimationFrame(frame);
    }

    function mountIn(root) {
        if (!root || !root.querySelectorAll) return;
        var list = root.querySelectorAll("canvas.fx-canvas");
        for (var i = 0; i < list.length; i++) {
            var c = list[i];
            if (c.__fxMounted) continue;
            c.__fxMounted = true;
            // Beyond the eager cap, defer mounting until the canvas nears the
            // viewport (the global background always mounts eagerly).
            if (
                lazyObserver &&
                instances.length >= MAX_EAGER &&
                c.getAttribute("data-global") !== "1"
            ) {
                pendingLazy.push(c);
                lazyObserver.observe(c);
                continue;
            }
            mount(c);
        }
    }

    function disposeIn(root) {
        for (var i = instances.length - 1; i >= 0; i--) {
            var inst = instances[i];
            var detached = !document.body.contains(inst.canvas);
            var within = root && root.contains && root.contains(inst.canvas);
            if (detached || within) {
                disposeInst(inst);
                instances.splice(i, 1);
            }
        }
        for (var j = pendingLazy.length - 1; j >= 0; j--) {
            var c = pendingLazy[j];
            var gone = !document.body.contains(c);
            var inRoot = root && root.contains && root.contains(c);
            if (gone || inRoot) {
                if (lazyObserver) lazyObserver.unobserve(c);
                c.__fxMounted = false;
                pendingLazy.splice(j, 1);
            }
        }
    }

    /* Build the markup for a decoration preview.
       pack: { preview, accent?, shape? }  (shape "sphere" → 3D-ball orb). */
    function buildLayers(pack) {
        var kind = pack && pack.preview;
        if (kind && SHADER_KINDS[kind]) {
            var attrs = 'class="fx-canvas" data-fx="' + kind + '"';
            if (pack.shape === "sphere") attrs += ' data-shape="sphere"';
            if (pack.accent && kind === "grid") attrs += ' data-accent="' + pack.accent + '"';
            return "<canvas " + attrs + "></canvas>";
        }
        if (kind === "fall") {
            var leaves = "";
            for (var i = 1; i <= 10; i++) {
                leaves +=
                    '<i class="vfall__leaf vfall__leaf--' +
                    (((i - 1) % 4) + 1) +
                    " vfall__leaf--n" +
                    i +
                    '"></i>';
            }
            return '<div class="vfall"><span class="vfall__haze"></span>' + leaves + "</div>";
        }
        return "";
    }

    var globalEl = null;
    var globalId = null;

    /* Mount (or clear) the site-wide Theme Mode background. */
    function setGlobal(pack) {
        var kind = pack && pack.preview;
        var supported = Boolean(kind && (SHADER_KINDS[kind] || kind === "fall"));
        if (!pack || !supported) {
            if (globalEl) {
                disposeIn(globalEl);
                if (globalEl.parentNode) globalEl.parentNode.removeChild(globalEl);
                globalEl = null;
                globalId = null;
            }
            if (document.body) document.body.removeAttribute("data-deco-bg");
            return;
        }
        if (globalEl && globalId === pack.id) return;
        if (globalEl) {
            disposeIn(globalEl);
            if (globalEl.parentNode) globalEl.parentNode.removeChild(globalEl);
            globalEl = null;
        }
        globalEl = document.createElement("div");
        globalEl.className = "vindevs-deco-bg";
        globalEl.setAttribute("data-preview", kind);
        globalEl.setAttribute("aria-hidden", "true");
        if (pack.accent) globalEl.style.setProperty("--decoration-accent", pack.accent);
        globalEl.innerHTML = buildLayers(pack);
        var canvas = globalEl.querySelector("canvas.fx-canvas");
        if (canvas) {
            // Full-viewport ambient layer: DPR 1 is plenty and 2 would 4x the
            // fragment shading cost of the most expensive canvas on the page.
            canvas.setAttribute("data-dpr", "1");
            canvas.setAttribute("data-global", "1");
        }
        document.body.appendChild(globalEl);
        document.body.setAttribute("data-deco-bg", kind);
        mountIn(globalEl);
        globalId = pack.id;
    }

    document.addEventListener("visibilitychange", function () {
        if (document.hidden || reduceMotion) return;
        for (var i = 0; i < instances.length; i++) {
            // startLoop skips instances that are already running or that the
            // IntersectionObserver has marked off-screen.
            startLoop(instances[i]);
        }
    });

    window.VinDecoFX = {
        mountIn: mountIn,
        disposeIn: disposeIn,
        buildLayers: buildLayers,
        setGlobal: setGlobal,
        shaderKinds: SHADER_KINDS
    };
})();
