// A mouse and keyboard for a KDE test session, through its own test protocol. Commands on stdin.
#include <stdio.h>
#include <string.h>
#include <poll.h>
#include <wayland-client.h>
#include "fake.h"
static struct org_kde_kwin_fake_input*f;
static void g(void*d,struct wl_registry*r,uint32_t n,const char*i,uint32_t v){if(!strcmp(i,"org_kde_kwin_fake_input"))f=wl_registry_bind(r,n,&org_kde_kwin_fake_input_interface,v<4?v:4);}
static void gr(void*d,struct wl_registry*r,uint32_t n){}
static const struct wl_registry_listener L={g,gr};
int main(){struct wl_display*d=wl_display_connect(0);if(!d)return 1;struct wl_registry*r=wl_display_get_registry(d);wl_registry_add_listener(r,&L,0);wl_display_roundtrip(d);if(!f){puts("no fake input");return 2;}
 org_kde_kwin_fake_input_authenticate(f,"test","test");char b[99],c;int x,y;
 while(fgets(b,99,stdin)){if(sscanf(b,"%c %d %d",&c,&x,&y)<2)continue;
  if(c=='m')org_kde_kwin_fake_input_pointer_motion_absolute(f,wl_fixed_from_int(x),wl_fixed_from_int(y));
  if(c=='b')org_kde_kwin_fake_input_button(f,272,x);
  if(c=='k')org_kde_kwin_fake_input_keyboard_key(f,x,y);
  wl_display_roundtrip(d);}
 return 0;}
