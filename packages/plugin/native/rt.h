#ifndef AR_RT_H
#define AR_RT_H
#include <math.h>
#include <stddef.h>
#include <stdint.h>
#include <string.h>
#define MAXV 16
#ifdef __wasm__
#define EXPORT(n) __attribute__((export_name(#n)))
__attribute__((import_module("env"),import_name("report"))) void host_report(int key,int index,int isBool,double value);
#else
#define EXPORT(n) __attribute__((visibility("default")))
extern void host_report(int key,int index,int isBool,double value);
#endif
static inline int js_truthy(double x){return x==x && x!=0.0;}
static inline double js_round(double x){double f=floor(x);return x-f>=0.5?f+1.0:f;}
static inline double js_sign(double x){return x>0?1.0:x<0?-1.0:x;}
static inline double js_fround(double x){return (double)(float)x;}
static inline double js_min(double a,double b){if(a!=a||b!=b)return NAN;if(a==0&&b==0)return signbit(a)?a:b;return a<b?a:b;}
static inline double js_max(double a,double b){if(a!=a||b!=b)return NAN;if(a==0&&b==0)return signbit(a)?b:a;return a>b?a:b;}
static inline double js_pow(double a,double b){if(b!=b)return NAN;if(fabs(a)==1.0&&isinf(b))return NAN;return pow(a,b);}
static inline int32_t js_i32(double x){if(x>-2147483649.0&&x<2147483648.0)return (int32_t)x;if(!isfinite(x))return 0;double m=fmod(trunc(x),4294967296.0);if(m<0)m+=4294967296.0;return (int32_t)(uint32_t)m;}
/* the length of a typed array made with x, and the bytes set aside for it */
static inline int js_length(double x){return x>=1&&x<=134217728.0?(int)x:0;}
static inline size_t room_of(int n,size_t size){return ((size_t)n*size+15u)&~(size_t)15u;}
#define ARR(T) static inline double rd_##T(const T*a,int n,double x){int i=(int)x;return (x>=0&&x<n&&(double)i==x)?(double)a[i]:NAN;} \
 static inline double wr_##T(T*a,int n,double x,double v){int i=(int)x;if(x>=0&&x<n&&(double)i==x)a[i]=(T)v;return v;}
ARR(float) ARR(double) ARR(int)
#define ARRI(T) static inline double rdi_##T(const T*a,int n,int i){return (unsigned)i<(unsigned)n?(double)a[i]:NAN;} static inline double wri_##T(T*a,int n,int i,double v){if((unsigned)i<(unsigned)n)a[i]=(T)v;return v;}
ARRI(float) ARRI(double) ARRI(int)
static inline int rdx_int(const int*a,int n,int i){return (unsigned)i<(unsigned)n?a[i]:0;}
/* live tables: the library's __tableMake / __tableStep */
typedef struct{double at,fade;float*d;}Pend;
typedef struct{float*a,*b,*base;int len,np;double k,step,fs,end;Pend pend[6];}Table;
static _Thread_local int tab_fi;
static void tab_init(Table*t,float*base,int len){memset(t,0,sizeof *t);t->base=t->a=base;t->len=len;}
static float*tab_push(Table*t,double at,double fade){if(t->np>=6)return 0;float*d=0;for(int i=0;i<8&&!d;i++){float*c=t->base+(size_t)i*t->len;int used=c==t->a||c==t->b;for(int k=0;k<t->np;k++)used|=c==t->pend[k].d;if(!used)d=c;}
 int k=t->np;while(k>0&&t->pend[k-1].at>at){t->pend[k]=t->pend[k-1];k--;}t->pend[k]=(Pend){at,fade,d};t->np++;return d;}
static inline double tab_read(const Table*t,double ph){double x=(ph-floor(ph))*t->len;int i0=js_i32(x);double f=x-i0;if(i0>=t->len)i0=0;int i1=i0+1==t->len?0:i0+1;
 double v=(double)t->a[i0]+((double)t->a[i1]-(double)t->a[i0])*f;if(t->b)v+=((double)t->b[i0]+((double)t->b[i1]-(double)t->b[i0])*f-v)*(t->k+t->step*tab_fi);return v;}
static inline double tab_at(const Table*t,double n){n=floor(n);if(!(n>=0&&n<t->len))return 0;double v=t->a[(int)n];if(t->b)v+=((double)t->b[(int)n]-v)*(t->k+t->step*tab_fi);return v;}
static int tab_step(Table*t,double frame,double frame0,int s,int n){if(t->b&&frame>=t->end){t->a=t->b;t->b=0;}
 while(t->np>0&&t->pend[0].at<=frame){Pend e=t->pend[0];for(int k=1;k<t->np;k++)t->pend[k-1]=t->pend[k];t->np--;if(e.fade<=0){t->a=e.d;t->b=0;continue;}
  if(t->b){double m=(frame-t->fs)/(t->end-t->fs);for(int k=0;k<t->len;k++)t->a[k]=(float)((double)t->a[k]+((double)t->b[k]-(double)t->a[k])*m);}t->b=e.d;t->fs=frame;t->end=frame+e.fade;}
 double stop=n;if(t->b){t->step=1/(t->end-t->fs);t->k=(frame-t->fs)*t->step-t->step*s;if(t->end-frame0<stop)stop=t->end-frame0;}
 if(t->np>0&&t->pend[0].at-frame0<stop)stop=t->pend[0].at-frame0;return stop>s?(int)stop:s+1;}
#endif
