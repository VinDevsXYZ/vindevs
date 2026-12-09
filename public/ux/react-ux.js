(() => {
    if (!window.React || !window.ReactDOM) return;

    const React = window.React;
    const ReactDOM = window.ReactDOM;
    const { useEffect, useMemo, useRef, useState } = React;

    const UX = (window.VinDevsReactUX = window.VinDevsReactUX || {});
    UX.enabled = true;

    const BALANCE_CACHE_KEY = "vindevs:balance";
    const CUTSCENE_DEFAULT_KEY = "vindevs-hype-cutscene";
    const ONBOARDING_KEY = "vindevs-onboarding";
    const THREE = window.THREE || null;

    const hypeStore = (() => {
        const listeners = new Set();
        let state = {
            enabled: false,
            theme: "",
            transition: "",
        };
        const notify = () => {
            listeners.forEach((fn) => fn(state));
        };
        return {
            get() {
                return state;
            },
            set(next) {
                if (!next || typeof next !== "object") return;
                state = {
                    ...state,
                    ...next,
                };
                notify();
            },
            subscribe(fn) {
                listeners.add(fn);
                return () => listeners.delete(fn);
            },
        };
    })();

    UX.setHypeState = (next) => hypeStore.set(next);

    const safeParseJson = (value) => {
        if (!value || typeof value !== "string") return null;
        try {
            return JSON.parse(value);
        } catch (error) {
            return null;
        }
    };

    const formatNumber = (value) => {
        const num = typeof value === "number" ? value : Number(value || 0);
        return Number.isFinite(num) ? num.toLocaleString("en-US") : "0";
    };

    const readSeedBalance = (key) => {
        const shell = document.querySelector("[data-balance-shell]");
        if (!shell) return null;
        const attr = key === "vinyls" ? shell.dataset.vinylsSeed : shell.dataset.vintokensSeed;
        if (attr === undefined) return null;
        const parsed = Number(attr);
        return Number.isFinite(parsed) ? parsed : null;
    };

    const readBalanceCache = () => {
        const cached = safeParseJson(localStorage.getItem(BALANCE_CACHE_KEY));
        if (!cached) return null;
        const vinyls = Number(cached.vinyls);
        const vinTokens = Number(cached.vinTokens);
        return {
            vinyls: Number.isFinite(vinyls) ? vinyls : null,
            vinTokens: Number.isFinite(vinTokens) ? vinTokens : null,
        };
    };

    const writeBalanceCache = (vinyls, vinTokens) => {
        try {
            localStorage.setItem(
                BALANCE_CACHE_KEY,
                JSON.stringify({
                    vinyls,
                    vinTokens,
                    updatedAt: Date.now(),
                })
            );
        } catch (error) {
            // ignore
        }
    };

    const balanceStore = (() => {
        const listeners = new Set();
        let state = {
            vinyls: readSeedBalance("vinyls"),
            vinTokens: readSeedBalance("vintokens"),
        };
        const cached = readBalanceCache();
        if (cached) {
            if (state.vinyls === null) state.vinyls = cached.vinyls;
            if (state.vinTokens === null) state.vinTokens = cached.vinTokens;
        }
        const notify = () => {
            listeners.forEach((fn) => fn(state));
        };
        return {
            get() {
                return state;
            },
            set(next) {
                if (!next) return;
                const updated = {
                    vinyls:
                        typeof next.vinyls === "number"
                            ? next.vinyls
                            : state.vinyls ?? 0,
                    vinTokens:
                        typeof next.vinTokens === "number"
                            ? next.vinTokens
                            : state.vinTokens ?? 0,
                };
                state = updated;
                writeBalanceCache(updated.vinyls, updated.vinTokens);
                notify();
            },
            subscribe(fn) {
                listeners.add(fn);
                return () => listeners.delete(fn);
            },
        };
    })();

    const applyExperience = (experience) => {
        if (!experience) return;
        const vinyls = Number(experience.vinyls ?? experience.vinylsBalance ?? 0);
        const vinTokens = Number(experience.vinTokens ?? experience.vinTokensBalance ?? 0);
        if (Number.isFinite(vinyls) || Number.isFinite(vinTokens)) {
            balanceStore.set({
                vinyls: Number.isFinite(vinyls) ? vinyls : undefined,
                vinTokens: Number.isFinite(vinTokens) ? vinTokens : undefined,
            });
        }
    };

    UX.updateBalance = (next) => balanceStore.set(next);
    window.VinDevsBalanceUpdate = (next) => balanceStore.set(next);

    document.addEventListener("vindevs:experience", (event) => {
        applyExperience(event.detail);
    });

    if (window.VinDevsExperience) {
        applyExperience(window.VinDevsExperience);
    }

    hypeStore.set({
        enabled: document.body?.getAttribute("data-hype-mode") === "true",
        theme: document.body?.getAttribute("data-hype-theme") || "",
    });

    const syncHypeFromDom = () => {
        hypeStore.set({
            enabled: document.body?.getAttribute("data-hype-mode") === "true",
            theme: document.body?.getAttribute("data-hype-theme") || "",
        });
    };

    UX.syncHypeFromDom = syncHypeFromDom;

    const renderInto = (node, element) => {
        if (!node) return;
        if (ReactDOM.createRoot) {
            if (!node.__vinDevsRoot) {
                node.__vinDevsRoot = ReactDOM.createRoot(node);
            }
            node.__vinDevsRoot.render(element);
            return;
        }
        if (ReactDOM.render) {
            ReactDOM.render(element, node);
        }
    };

    const useBalance = (type) => {
        const [value, setValue] = useState(() => {
            const state = balanceStore.get();
            return type === "vinyls" ? state.vinyls ?? 0 : state.vinTokens ?? 0;
        });
        useEffect(() => {
            return balanceStore.subscribe((state) => {
                const next = type === "vinyls" ? state.vinyls ?? 0 : state.vinTokens ?? 0;
                setValue(next);
            });
        }, [type]);
        return value;
    };

    const CountUp = ({
        value,
        duration = 0.65,
        className = "",
    }) => {
        const ref = useRef(null);
        const previous = useRef(value);
        const rafRef = useRef(0);

        useEffect(() => {
            const start = previous.current;
            const end = value;
            const startTime = performance.now();
            const run = (now) => {
                const elapsed = now - startTime;
                const t = Math.min(1, elapsed / (duration * 1000));
                const eased = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
                const current = start + (end - start) * eased;
                if (ref.current) {
                    ref.current.textContent = formatNumber(current);
                }
                if (t < 1) {
                    rafRef.current = requestAnimationFrame(run);
                } else {
                    previous.current = end;
                }
            };
            cancelAnimationFrame(rafRef.current);
            rafRef.current = requestAnimationFrame(run);
            return () => cancelAnimationFrame(rafRef.current);
        }, [value, duration]);

        return React.createElement("span", { ref, className });
    };

    const BalanceValue = ({ type }) => {
        const value = useBalance(type);
        return React.createElement(CountUp, { value });
    };

    const mountBalance = () => {
        const vinylsTarget = document.querySelector(
            "[data-balance='vinyls'] [data-balance-value]"
        );
        const tokensTarget = document.querySelector(
            "[data-balance='vintokens'] [data-balance-value]"
        );
        if (vinylsTarget && !vinylsTarget.dataset.reactBound) {
            vinylsTarget.dataset.reactBound = "true";
            renderInto(
                vinylsTarget,
                React.createElement(BalanceValue, { type: "vinyls" })
            );
        }
        if (tokensTarget && !tokensTarget.dataset.reactBound) {
            tokensTarget.dataset.reactBound = "true";
            renderInto(
                tokensTarget,
                React.createElement(BalanceValue, { type: "vintokens" })
            );
        }
    };

    const ThemeModeLayer = () => {
        const [state, setState] = useState(() => hypeStore.get());
        useEffect(() => {
            return hypeStore.subscribe((next) => setState(next));
        }, []);
        const isActive = Boolean(state.enabled);
        const transition = state.transition || "";
        const theme = state.theme || "";
        return React.createElement("div", {
            className: "hype-react-layer",
            "data-active": isActive ? "true" : "false",
            "data-transition": transition,
            "data-theme": theme,
            "aria-hidden": "true",
        });
    };

    const mountThemeLayer = () => {
        if (document.querySelector(".hype-react-layer")) return;
        const container = document.createElement("div");
        container.id = "hype-react-layer-root";
        document.body.appendChild(container);
        renderInto(container, React.createElement(ThemeModeLayer));
    };

    const OnboardingGuide = ({ container }) => {
        const [active, setActive] = useState(false);
        useEffect(() => {
            let shouldShow = true;
            try {
                shouldShow = !localStorage.getItem(ONBOARDING_KEY);
            } catch (error) {
                shouldShow = true;
            }
            setActive(shouldShow);
        }, []);

        useEffect(() => {
            if (!container) return;
            container.setAttribute("data-active", active ? "true" : "false");
        }, [container, active]);

        const dismiss = () => {
            setActive(false);
            try {
                localStorage.setItem(ONBOARDING_KEY, "1");
            } catch (error) {
                // ignore
            }
        };

        return React.createElement(
            React.Fragment,
            null,
            React.createElement("h3", null, "Welcome!"),
            React.createElement("p", null, "Here is a tiny guide to get going."),
            React.createElement(
                "ol",
                null,
                React.createElement("li", null, "Open your profile."),
                React.createElement("li", null, "Build a portfolio."),
                React.createElement("li", null, "Post or hire in the marketplace."),
                React.createElement("li", null, "Need help? Open a ticket.")
            ),
            React.createElement(
                "div",
                { className: "onboarding-actions u-row-8" },
                React.createElement(
                    "a",
                    { className: "apply-button", href: "/profile" },
                    "Open profile"
                ),
                React.createElement(
                    "button",
                    { className: "ghost-button", type: "button", onClick: dismiss },
                    "Got it"
                )
            )
        );
    };

    const mountOnboarding = () => {
        const container = document.querySelector("[data-onboarding]");
        if (!container || container.dataset.reactBound) return;
        container.dataset.reactBound = "true";
        renderInto(container, React.createElement(OnboardingGuide, { container }));
    };

    const LASER_VERT = `
precision highp float;
attribute vec3 position;
void main(){
  gl_Position = vec4(position, 1.0);
}
`;

    const LASER_FRAG = `
#ifdef GL_ES
#extension GL_OES_standard_derivatives : enable
#endif
precision highp float;
precision mediump int;

uniform float iTime;
uniform vec3 iResolution;
uniform vec4 iMouse;
uniform float uWispDensity;
uniform float uTiltScale;
uniform float uFlowTime;
uniform float uFogTime;
uniform float uBeamXFrac;
uniform float uBeamYFrac;
uniform float uFlowSpeed;
uniform float uVLenFactor;
uniform float uHLenFactor;
uniform float uFogIntensity;
uniform float uFogScale;
uniform float uWSpeed;
uniform float uWIntensity;
uniform float uFlowStrength;
uniform float uDecay;
uniform float uFalloffStart;
uniform float uFogFallSpeed;
uniform vec3 uColor;
uniform float uFade;

#define PI 3.14159265359
#define TWO_PI 6.28318530718
#define EPS 1e-6
#define EDGE_SOFT (DT_LOCAL*4.0)
#define DT_LOCAL 0.0038
#define TAP_RADIUS 6
#define R_H 150.0
#define R_V 150.0
#define FLARE_HEIGHT 16.0
#define FLARE_AMOUNT 8.0
#define FLARE_EXP 2.0
#define TOP_FADE_START 0.1
#define TOP_FADE_EXP 1.0
#define FLOW_PERIOD 0.5
#define FLOW_SHARPNESS 1.5

#define W_BASE_X 1.5
#define W_LAYER_GAP 0.25
#define W_LANES 10
#define W_SIDE_DECAY 0.5
#define W_HALF 0.01
#define W_AA 0.15
#define W_CELL 20.0
#define W_SEG_MIN 0.01
#define W_SEG_MAX 0.55
#define W_CURVE_AMOUNT 15.0
#define W_CURVE_RANGE (FLARE_HEIGHT - 3.0)
#define W_BOTTOM_EXP 10.0

#define FOG_ON 1
#define FOG_CONTRAST 1.2
#define FOG_SPEED_U 0.1
#define FOG_SPEED_V -0.1
#define FOG_OCTAVES 5
#define FOG_BOTTOM_BIAS 0.8
#define FOG_TILT_TO_MOUSE 0.05
#define FOG_TILT_DEADZONE 0.01
#define FOG_TILT_MAX_X 0.35
#define FOG_TILT_SHAPE 1.5
#define FOG_BEAM_MIN 0.0
#define FOG_BEAM_MAX 0.75
#define FOG_MASK_GAMMA 0.5
#define FOG_EXPAND_SHAPE 12.2
#define FOG_EDGE_MIX 0.5

#define HFOG_EDGE_START 0.20
#define HFOG_EDGE_END 0.98
#define HFOG_EDGE_GAMMA 1.4
#define HFOG_Y_RADIUS 25.0
#define HFOG_Y_SOFT 60.0

#define EDGE_X0 0.22
#define EDGE_X1 0.995
#define EDGE_X_GAMMA 1.25
#define EDGE_LUMA_T0 0.0
#define EDGE_LUMA_T1 2.0
#define DITHER_STRENGTH 1.0

    float g(float x){return x<=0.00031308?12.92*x:1.055*pow(x,1.0/2.4)-0.055;}
    float bs(vec2 p,vec2 q,float powr){
        float d=distance(p,q),f=powr*uFalloffStart,r=(f*f)/(d*d+EPS);
        return powr*min(1.0,r);
    }
    float bsa(vec2 p,vec2 q,float powr,vec2 s){
        vec2 d=p-q; float dd=(d.x*d.x)/(s.x*s.x)+(d.y*d.y)/(s.y*s.y),f=powr*uFalloffStart,r=(f*f)/(dd+EPS);
        return powr*min(1.0,r);
    }
    float tri01(float x){float f=fract(x);return 1.0-abs(f*2.0-1.0);}
    float tauWf(float t,float tmin,float tmax){float a=smoothstep(tmin,tmin+EDGE_SOFT,t),b=1.0-smoothstep(tmax-EDGE_SOFT,tmax,t);return max(0.0,a*b);} 
    float h21(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+34.123);return fract(p.x*p.y);}
    float vnoise(vec2 p){
        vec2 i=floor(p),f=fract(p);
        float a=h21(i),b=h21(i+vec2(1,0)),c=h21(i+vec2(0,1)),d=h21(i+vec2(1,1));
        vec2 u=f*f*(3.0-2.0*f);
        return mix(mix(a,b,u.x),mix(c,d,u.x),u.y);
    }
    float fbm2(vec2 p){
        float v=0.0,amp=0.6; mat2 m=mat2(0.86,0.5,-0.5,0.86);
        for(int i=0;i<FOG_OCTAVES;++i){v+=amp*vnoise(p); p=m*p*2.03+17.1; amp*=0.52;}
        return v;
    }
    float rGate(float x,float l){float a=smoothstep(0.0,W_AA,x),b=1.0-smoothstep(l,l+W_AA,x);return max(0.0,a*b);}
    float flareY(float y){float t=clamp(1.0-(clamp(y,0.0,FLARE_HEIGHT)/max(FLARE_HEIGHT,EPS)),0.0,1.0);return pow(t,FLARE_EXP);}

    float vWisps(vec2 uv,float topF){
    float y=uv.y,yf=(y+uFlowTime*uWSpeed)/W_CELL;
    float dRaw=clamp(uWispDensity,0.0,2.0),d=dRaw<=0.0?1.0:dRaw;
    float lanesF=floor(float(W_LANES)*min(d,1.0)+0.5);
    int lanes=int(max(1.0,lanesF));
    float sp=min(d,1.0),ep=max(d-1.0,0.0);
    float fm=flareY(max(y,0.0)),rm=clamp(1.0-(y/max(W_CURVE_RANGE,EPS)),0.0,1.0),cm=fm*rm;
    const float G=0.05; float xS=1.0+(FLARE_AMOUNT*W_CURVE_AMOUNT*G)*cm;
    float sPix=clamp(y/R_V,0.0,1.0),bGain=pow(1.0-sPix,W_BOTTOM_EXP),sum=0.0;
    for(int s=0;s<2;++s){
        float sgn=s==0?-1.0:1.0;
        for(int i=0;i<W_LANES;++i){
            if(i>=lanes) break;
            float off=W_BASE_X+float(i)*W_LAYER_GAP,xc=sgn*(off*xS);
            float dx=abs(uv.x-xc),lat=1.0-smoothstep(W_HALF,W_HALF+W_AA,dx),amp=exp(-off*W_SIDE_DECAY);
            float seed=h21(vec2(off,sgn*17.0)),yf2=yf+seed*7.0,ci=floor(yf2),fy=fract(yf2);
            float seg=mix(W_SEG_MIN,W_SEG_MAX,h21(vec2(ci,off*2.3)));
            float spR=h21(vec2(ci,off+sgn*31.0)),seg1=rGate(fy,seg)*step(spR,sp);
            if(ep>0.0){float spR2=h21(vec2(ci*3.1+7.0,off*5.3+sgn*13.0)); float f2=fract(fy+0.5); seg1+=rGate(f2,seg*0.9)*step(spR2,ep);}
            sum+=amp*lat*seg1;
        }
    }
    float span=smoothstep(-3.0,0.0,y)*(1.0-smoothstep(R_V-6.0,R_V,y));
    return uWIntensity*sum*topF*bGain*span;
}

void mainImage(out vec4 fc,in vec2 frag){
    vec2 C=iResolution.xy*.5; float invW=1.0/max(C.x,1.0);
    float sc=512.0/iResolution.x*.4;
    vec2 uv=(frag-C)*sc,off=vec2(uBeamXFrac*iResolution.x*sc,uBeamYFrac*iResolution.y*sc);
    vec2 uvc = uv - off;
    float a=0.0,b=0.0;
    float basePhase=1.5*PI+uDecay*.5; float tauMin=basePhase-uDecay; float tauMax=basePhase;
    float cx=clamp(uvc.x/(R_H*uHLenFactor),-1.0,1.0),tH=clamp(TWO_PI-acos(cx),tauMin,tauMax);
    for(int k=-TAP_RADIUS;k<=TAP_RADIUS;++k){
        float tu=tH+float(k)*DT_LOCAL,wt=tauWf(tu,tauMin,tauMax); if(wt<=0.0) continue;
        float spd=max(abs(sin(tu)),0.02),u=clamp((basePhase-tu)/max(uDecay,EPS),0.0,1.0),env=pow(1.0-abs(u*2.0-1.0),0.8);
        vec2 p=vec2((R_H*uHLenFactor)*cos(tu),0.0);
        a+=wt*bs(uvc,p,env*spd);
    }
    float yPix=uvc.y,cy=clamp(-yPix/(R_V*uVLenFactor),-1.0,1.0),tV=clamp(TWO_PI-acos(cy),tauMin,tauMax);
    for(int k=-TAP_RADIUS;k<=TAP_RADIUS;++k){
        float tu=tV+float(k)*DT_LOCAL,wt=tauWf(tu,tauMin,tauMax); if(wt<=0.0) continue;
        float yb=(-R_V)*cos(tu),s=clamp(yb/R_V,0.0,1.0),spd=max(abs(sin(tu)),0.02);
        float env=pow(1.0-s,0.6)*spd;
        float cap=1.0-smoothstep(TOP_FADE_START,1.0,s); cap=pow(cap,TOP_FADE_EXP); env*=cap;
        float ph=s/max(FLOW_PERIOD,EPS)+uFlowTime*uFlowSpeed;
        float fl=pow(tri01(ph),FLOW_SHARPNESS);
        env*=mix(1.0-uFlowStrength,1.0,fl);
        float yp=(-R_V*uVLenFactor)*cos(tu),m=pow(smoothstep(FLARE_HEIGHT,0.0,yp),FLARE_EXP),wx=1.0+FLARE_AMOUNT*m;
        vec2 sig=vec2(wx,1.0),p=vec2(0.0,yp);
        float mask=step(0.0,yp);
        b+=wt*bsa(uvc,p,mask*env,sig);
    }
    float sPix=clamp(yPix/R_V,0.0,1.0),topA=pow(1.0-smoothstep(TOP_FADE_START,1.0,sPix),TOP_FADE_EXP);
    float L=a+b*topA;
    float w=vWisps(vec2(uvc.x,yPix),topA);
    float fog=0.0;
#if FOG_ON
    vec2 fuv=uvc*uFogScale;
    float mAct=step(1.0,length(iMouse.xy)),nx=((iMouse.x-C.x)*invW)*mAct;
    float ax = abs(nx);
    float stMag = mix(ax, pow(ax, FOG_TILT_SHAPE), 0.35);
    float st = sign(nx) * stMag * uTiltScale;
    st = clamp(st, -FOG_TILT_MAX_X, FOG_TILT_MAX_X);
    vec2 dir=normalize(vec2(st,1.0));
    fuv+=uFogTime*uFogFallSpeed*dir;
    vec2 prp=vec2(-dir.y,dir.x);
    fuv+=prp*(0.08*sin(dot(uvc,prp)*0.08+uFogTime*0.9));
    float n=fbm2(fuv+vec2(fbm2(fuv+vec2(7.3,2.1)),fbm2(fuv+vec2(-3.7,5.9)))*0.6);
    n=pow(clamp(n,0.0,1.0),FOG_CONTRAST);
    float pixW = 1.0 / max(iResolution.y, 1.0);
#ifdef GL_OES_standard_derivatives
    float wL = max(fwidth(L), pixW);
#else
    float wL = pixW;
#endif
    float m0=pow(smoothstep(FOG_BEAM_MIN - wL, FOG_BEAM_MAX + wL, L),FOG_MASK_GAMMA);
    float bm=1.0-pow(1.0-m0,FOG_EXPAND_SHAPE); bm=mix(bm*m0,bm,FOG_EDGE_MIX);
    float yP=1.0-smoothstep(HFOG_Y_RADIUS,HFOG_Y_RADIUS+HFOG_Y_SOFT,abs(yPix));
    float nxF=abs((frag.x-C.x)*invW),hE=1.0-smoothstep(HFOG_EDGE_START,HFOG_EDGE_END,nxF); hE=pow(clamp(hE,0.0,1.0),HFOG_EDGE_GAMMA);
    float hW=mix(1.0,hE,clamp(yP,0.0,1.0));
    float bBias=mix(1.0,1.0-sPix,FOG_BOTTOM_BIAS);
    float browserFogIntensity = uFogIntensity;
    browserFogIntensity *= 1.8;
    float radialFade = 1.0 - smoothstep(0.0, 0.7, length(uvc) / 120.0);
    float safariFog = n * browserFogIntensity * bBias * bm * hW * radialFade;
    fog = safariFog;
#endif
    float LF=L+fog;
    float dith=(h21(frag)-0.5)*(DITHER_STRENGTH/255.0);
    float tone=g(LF+w);
    vec3 col=tone*uColor+dith;
    float alpha=clamp(g(L+w*0.6)+dith*0.6,0.0,1.0);
    float nxE=abs((frag.x-C.x)*invW),xF=pow(clamp(1.0-smoothstep(EDGE_X0,EDGE_X1,nxE),0.0,1.0),EDGE_X_GAMMA);
    float scene=LF+max(0.0,w)*0.5,hi=smoothstep(EDGE_LUMA_T0,EDGE_LUMA_T1,scene);
    float eM=mix(xF,1.0,hi);
    col*=eM; alpha*=eM;
    col*=uFade; alpha*=uFade;
    fc=vec4(col,alpha);
}

void main(){
  vec4 fc;
  mainImage(fc, gl_FragCoord.xy);
  gl_FragColor = fc;
}
`;

    const hexToRgb = (hex) => {
        if (!hex || typeof hex !== "string") return { r: 1, g: 1, b: 1 };
        let c = hex.trim();
        if (c[0] === "#") c = c.slice(1);
        if (c.length === 3) {
            c = c
                .split("")
                .map((x) => x + x)
                .join("");
        }
        const n = parseInt(c, 16);
        if (Number.isNaN(n)) return { r: 1, g: 1, b: 1 };
        return {
            r: ((n >> 16) & 255) / 255,
            g: ((n >> 8) & 255) / 255,
            b: (n & 255) / 255,
        };
    };

    const LaserFlow = ({
        className,
        style,
        wispDensity = 1,
        dpr,
        mouseSmoothTime = 0.0,
        mouseTiltStrength = 0.01,
        horizontalBeamOffset = 0.1,
        verticalBeamOffset = 0.0,
        flowSpeed = 0.35,
        verticalSizing = 2.0,
        horizontalSizing = 0.5,
        fogIntensity = 0.45,
        fogScale = 0.3,
        wispSpeed = 15.0,
        wispIntensity = 5.0,
        flowStrength = 0.25,
        decay = 1.1,
        falloffStart = 1.2,
        fogFallSpeed = 0.6,
        color = "#FF79C6",
    }) => {
        const mountRef = useRef(null);
        const rendererRef = useRef(null);
        const uniformsRef = useRef(null);
        const rectRef = useRef(null);
        const hasFadedRef = useRef(false);

        useEffect(() => {
            if (!THREE || !mountRef.current) return;
            const mount = mountRef.current;
            const renderer = new THREE.WebGLRenderer({
                antialias: false,
                alpha: false,
                depth: false,
                stencil: false,
                powerPreference: "high-performance",
                premultipliedAlpha: false,
                preserveDrawingBuffer: false,
                failIfMajorPerformanceCaveat: false,
                logarithmicDepthBuffer: false,
            });
            rendererRef.current = renderer;

            const pixelRatio = Math.min(dpr ?? (window.devicePixelRatio || 1), 2);
            renderer.setPixelRatio(pixelRatio);
            renderer.outputColorSpace = THREE.SRGBColorSpace;
            renderer.setClearColor(0x000000, 1);
            const canvas = renderer.domElement;
            canvas.style.width = "100%";
            canvas.style.height = "100%";
            canvas.style.display = "block";
            mount.appendChild(canvas);

            const scene = new THREE.Scene();
            const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

            const geometry = new THREE.BufferGeometry();
            geometry.setAttribute(
                "position",
                new THREE.BufferAttribute(
                    new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]),
                    3
                )
            );

            const uniforms = {
                iTime: { value: 0 },
                iResolution: { value: new THREE.Vector3(1, 1, 1) },
                iMouse: { value: new THREE.Vector4(0, 0, 0, 0) },
                uWispDensity: { value: wispDensity },
                uTiltScale: { value: mouseTiltStrength },
                uFlowTime: { value: 0 },
                uFogTime: { value: 0 },
                uBeamXFrac: { value: horizontalBeamOffset },
                uBeamYFrac: { value: verticalBeamOffset },
                uFlowSpeed: { value: flowSpeed },
                uVLenFactor: { value: verticalSizing },
                uHLenFactor: { value: horizontalSizing },
                uFogIntensity: { value: fogIntensity },
                uFogScale: { value: fogScale },
                uWSpeed: { value: wispSpeed },
                uWIntensity: { value: wispIntensity },
                uFlowStrength: { value: flowStrength },
                uDecay: { value: decay },
                uFalloffStart: { value: falloffStart },
                uFogFallSpeed: { value: fogFallSpeed },
                uColor: { value: new THREE.Vector3(1, 1, 1) },
                uFade: { value: hasFadedRef.current ? 1 : 0 },
            };
            uniformsRef.current = uniforms;

            const material = new THREE.RawShaderMaterial({
                vertexShader: LASER_VERT,
                fragmentShader: LASER_FRAG,
                uniforms,
                transparent: false,
                depthTest: false,
                depthWrite: false,
                blending: THREE.NormalBlending,
            });

            const mesh = new THREE.Mesh(geometry, material);
            mesh.frustumCulled = false;
            scene.add(mesh);

            const setSizeNow = () => {
                const w = mount.clientWidth || 1;
                const h = mount.clientHeight || 1;
                renderer.setSize(w, h, false);
                uniforms.iResolution.value.set(w * pixelRatio, h * pixelRatio, pixelRatio);
                rectRef.current = canvas.getBoundingClientRect();
            };
            setSizeNow();
            const ro = new ResizeObserver(setSizeNow);
            ro.observe(mount);

            const mouseTarget = new THREE.Vector2(0, 0);
            const mouseSmooth = new THREE.Vector2(0, 0);

            const updateMouse = (clientX, clientY) => {
                const rect = rectRef.current;
                if (!rect) return;
                const x = clientX - rect.left;
                const y = clientY - rect.top;
                const ratio = pixelRatio;
                const h = rect.height * ratio;
                mouseTarget.set(x * ratio, h - y * ratio);
            };

            const onMove = (ev) => updateMouse(ev.clientX, ev.clientY);
            const onLeave = () => mouseTarget.set(0, 0);
            canvas.addEventListener("pointermove", onMove, { passive: true });
            canvas.addEventListener("pointerdown", onMove, { passive: true });
            canvas.addEventListener("pointerenter", onMove, { passive: true });
            canvas.addEventListener("pointerleave", onLeave, { passive: true });

            let prevTime = 0;
            let raf = 0;
            let fade = hasFadedRef.current ? 1 : 0;

            const animate = (now) => {
                raf = requestAnimationFrame(animate);
                const t = now * 0.001;
                const dt = Math.min(0.033, Math.max(0.001, t - prevTime));
                prevTime = t;
                uniforms.iTime.value = t;
                uniforms.uFlowTime.value += dt;
                uniforms.uFogTime.value += dt;
                if (!hasFadedRef.current) {
                    fade = Math.min(1, fade + dt / 1.0);
                    uniforms.uFade.value = fade;
                    if (fade >= 1) hasFadedRef.current = true;
                }
                const tau = Math.max(1e-3, mouseSmoothTime);
                const alpha = 1 - Math.exp(-dt / tau);
                mouseSmooth.lerp(mouseTarget, alpha);
                uniforms.iMouse.value.set(mouseSmooth.x, mouseSmooth.y, 0, 0);
                renderer.render(scene, camera);
            };
            raf = requestAnimationFrame(animate);

            return () => {
                cancelAnimationFrame(raf);
                ro.disconnect();
                canvas.removeEventListener("pointermove", onMove);
                canvas.removeEventListener("pointerdown", onMove);
                canvas.removeEventListener("pointerenter", onMove);
                canvas.removeEventListener("pointerleave", onLeave);
                geometry.dispose();
                material.dispose();
                renderer.dispose();
                if (mount.contains(canvas)) mount.removeChild(canvas);
            };
        }, [dpr]);

        useEffect(() => {
            const uniforms = uniformsRef.current;
            if (!uniforms) return;
            uniforms.uWispDensity.value = wispDensity;
            uniforms.uTiltScale.value = mouseTiltStrength;
            uniforms.uBeamXFrac.value = horizontalBeamOffset;
            uniforms.uBeamYFrac.value = verticalBeamOffset;
            uniforms.uFlowSpeed.value = flowSpeed;
            uniforms.uVLenFactor.value = verticalSizing;
            uniforms.uHLenFactor.value = horizontalSizing;
            uniforms.uFogIntensity.value = fogIntensity;
            uniforms.uFogScale.value = fogScale;
            uniforms.uWSpeed.value = wispSpeed;
            uniforms.uWIntensity.value = wispIntensity;
            uniforms.uFlowStrength.value = flowStrength;
            uniforms.uDecay.value = decay;
            uniforms.uFalloffStart.value = falloffStart;
            uniforms.uFogFallSpeed.value = fogFallSpeed;
            const rgb = hexToRgb(color || "#ffffff");
            uniforms.uColor.value.set(rgb.r, rgb.g, rgb.b);
        }, [
            wispDensity,
            mouseTiltStrength,
            horizontalBeamOffset,
            verticalBeamOffset,
            flowSpeed,
            verticalSizing,
            horizontalSizing,
            fogIntensity,
            fogScale,
            wispSpeed,
            wispIntensity,
            flowStrength,
            decay,
            falloffStart,
            fogFallSpeed,
            color,
        ]);

        return React.createElement("div", {
            ref: mountRef,
            className: "laser-flow-container" + (className ? " " + className : ""),
            style,
        });
    };

    const useCutsceneState = (container, storageKey) => {
        const [active, setActive] = useState(false);
        useEffect(() => {
            if (!container) return;
            if (active) {
                requestAnimationFrame(() =>
                    container.setAttribute("data-active", "true")
                );
            } else {
                container.removeAttribute("data-active");
            }
        }, [container, active]);

        const markSeen = () => {
            try {
                sessionStorage.setItem(storageKey, Date.now().toString());
            } catch (error) {
                // ignore
            }
        };

        const dismiss = () => {
            setActive(false);
            markSeen();
            setTimeout(() => {
                if (container && container.parentNode) {
                    container.parentNode.removeChild(container);
                }
            }, 420);
        };

        useEffect(() => {
            const timer = setTimeout(() => {
                dismiss();
            }, 4200);
            return () => clearTimeout(timer);
        }, []);

        useEffect(() => {
            setActive(true);
        }, []);

        return { dismiss };
    };

    const HypeCutscene = ({ container, name, warning, storageKey }) => {
        const { dismiss } = useCutsceneState(container, storageKey);
        const skipRef = useRef(null);
        const [beamOffset, setBeamOffset] = useState({ x: 0.02, y: 0 });

        useEffect(() => {
            if (!container || !skipRef.current) return;
            let raf = 0;
            const measure = () => {
                const host = container.getBoundingClientRect();
                const target = skipRef.current.getBoundingClientRect();
                const centerX = target.left + target.width / 2;
                const centerY = target.top + target.height / 2;
                const xFrac = (centerX - host.left - host.width / 2) / host.width;
                const yFrac = (host.top + host.height / 2 - centerY) / host.height;
                const from = { x: beamOffset.x, y: beamOffset.y };
                const to = { x: xFrac, y: yFrac };
                const start = performance.now() + 120;
                const duration = 480;
                const tick = (now) => {
                    if (now < start) {
                        raf = requestAnimationFrame(tick);
                        return;
                    }
                    const t = Math.min(1, (now - start) / duration);
                    const eased =
                        t < 0.5
                            ? 4 * t * t * t
                            : 1 - Math.pow(-2 * t + 2, 3) / 2;
                    setBeamOffset({
                        x: from.x + (to.x - from.x) * eased,
                        y: from.y + (to.y - from.y) * eased,
                    });
                    if (t < 1) {
                        raf = requestAnimationFrame(tick);
                    }
                };
                raf = requestAnimationFrame(tick);
            };
            measure();
            window.addEventListener("resize", measure);
            return () => {
                cancelAnimationFrame(raf);
                window.removeEventListener("resize", measure);
            };
        }, [container]);

        return React.createElement(
            React.Fragment,
            null,
            React.createElement("div", { className: "hype-burst" }),
            React.createElement(
                "div",
                { className: "hype-laser", "aria-hidden": "true" },
                THREE
                    ? React.createElement(LaserFlow, {
                          horizontalBeamOffset: beamOffset.x,
                          verticalBeamOffset: beamOffset.y,
                          wispIntensity: 6.5,
                          fogIntensity: 0.5,
                          flowSpeed: 0.4,
                          color: "#8ad9ff",
                      })
                    : null
            ),
            React.createElement(
                "div",
                { className: "hype-core" },
                React.createElement("div", { className: "hype-note" }, name),
                React.createElement("h3", null, name + " activated"),
                React.createElement("p", null, warning),
                React.createElement(
                    "p",
                    null,
                    "Theme Mode applies a new background pack and style overlays across VinDevs. Enjoy the upgraded look across every page."
                ),
                React.createElement(
                    "div",
                    { className: "hype-actions" },
                    React.createElement(
                        "button",
                        {
                            type: "button",
                            className: "apply-button",
                            onClick: dismiss,
                        },
                        "Stay in " + name
                    ),
                    React.createElement(
                        "button",
                        {
                            ref: skipRef,
                            type: "button",
                            className: "ghost-button",
                            onClick: dismiss,
                        },
                        "Skip cutscene"
                    )
                )
            )
        );
    };

    const shouldShowCutscene = (storageKey) => {
        try {
            return !sessionStorage.getItem(storageKey);
        } catch (error) {
            return true;
        }
    };

    UX.showHypeCutscene = ({ name, warning, storageKey }) => {
        const key = storageKey || CUTSCENE_DEFAULT_KEY;
        if (!shouldShowCutscene(key)) return;
        if (document.querySelector(".hype-cutscene")) return;
        const container = document.createElement("div");
        container.className = "hype-cutscene";
        document.body.appendChild(container);
        renderInto(
            container,
            React.createElement(HypeCutscene, {
                container,
                name,
                warning,
                storageKey: key,
            })
        );
    };

    const boot = () => {
        if (document.body) {
            document.body.setAttribute("data-hype-react", "true");
        }
        if (document.documentElement) {
            document.documentElement.setAttribute("data-hype-react", "true");
        }
        mountBalance();
        syncHypeFromDom();
        mountThemeLayer();
        mountOnboarding();
        const sparkLayer = document.querySelector(".hype-spark-layer");
        if (sparkLayer && sparkLayer.parentNode) {
            sparkLayer.parentNode.removeChild(sparkLayer);
        }
    };

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", boot, { once: true });
    } else {
        boot();
    }
})();
