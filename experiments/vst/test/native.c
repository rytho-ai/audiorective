// loads one generated .so, replays the recorded blocks, compares with the JavaScript output, times each block
#include <dlfcn.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <math.h>
#include <time.h>
void host_report(int k,int i,int b,double v){}
static double now(){struct timespec t;clock_gettime(CLOCK_MONOTONIC,&t);return t.tv_sec*1e6+t.tv_nsec/1e3;}
static int cmp(const void*a,const void*b){double x=*(double*)a,y=*(double*)b;return x<y?-1:x>y;}
int main(int c,char**a){void*h=dlopen(a[1],RTLD_NOW);if(!h){puts(dlerror());return 1;}FILE*f=fopen(a[2],"rb"),*r=fopen(a[3],"rb");int ni=atoi(a[4]),no=atoi(a[5]),np=atoi(a[6]),V=atoi(a[8]);int ov[16];char*t=strtok(a[7],",");for(int i=0;i<no;i++){ov[i]=atoi(t);t=strtok(0,",");}
 #define S(R,N,...) R(*N)(__VA_ARGS__)=(R(*)(__VA_ARGS__))dlsym(h,#N)
 S(float*,ptr_in,void);S(float*,ptr_out,void);S(float*,ptr_par,void);S(int*,ptr_conn,void);S(void,init,int,double);S(float*,table_set,int,double,double);S(void,process,int,double);
 int hd[2];double max=0,sum=0;static double us[1<<16],best[1<<16];int n=0;float ref[128];double raw[5];for(int rep=0;rep<5;rep++){rewind(f);rewind(r);init(V,a[9]?atof(a[9]):48000);n=0;sum=0;raw[rep]=0;
 while(fread(hd,4,2,f)==2){for(int e=0;e<hd[1];e++){int q[4];fread(q,4,4,f);fread(table_set(q[0],q[1],q[2]),4,q[3],f);}if(ni){fread(ptr_in(),4,ni*2048,f);fread(ptr_conn(),4,ni,f);}if(np)fread(ptr_par(),4,np,f);memset(ptr_out(),0,no*2048*4);double t0=now();process(hd[0],n*128.0);double d=now()-t0;if(d>raw[rep])raw[rep]=d;if(!rep||d<best[n])best[n]=d;n++;sum+=d;
  for(int k=0;k<no;k++)for(int v=0;v<ov[k];v++){fread(ref,4,128,r);for(int i=0;i<128;i++){double e=fabs((double)ref[i]-ptr_out()[(k*16+v)*128+i]);if(!rep&&(e>max||e!=e))max=e;}}}
 }qsort(best,n,8,cmp);qsort(raw,5,8,cmp);printf("{\"max\":%.9g,\"ms\":%.1f,\"worst\":%.1f,\"worstRawMedian\":%.1f,\"worstRawMax\":%.1f,\"p999\":%.1f}",max,sum/1000,best[n-1],raw[2],raw[4],best[(int)(n*.999)]);}
