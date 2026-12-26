export R=$2 ARGS=$3 SHELL_TOO=$4 HOME=/tmp/h$2 XDG_RUNTIME_DIR=/tmp/h$2/run WALLRECO_TRACE=/tmp/h$2/trace APP=$1 HERE=$(cd $(dirname $0); pwd) KWIN_WAYLAND_NO_PERMISSION_CHECKS=1 KWIN_SCREENSHOT_NO_PERMISSION_CHECKS=1 KWIN_EFFECTS_FORCE_ANIMATIONS=1 WEBKIT_DISABLE_SANDBOX_THIS_IS_DANGEROUS=1
mkdir -p $HOME/.local/share/com.tim.wallreco $HOME/.config; mkdir -m 700 -p $XDG_RUNTIME_DIR; python3 $HERE/mkpic.py $HOME/.local/share/com.tim.wallreco/wallreco.json
setcap -r $(command -v kwin_wayland) 2>/dev/null; cd $HERE; X=/usr/share/plasma-wayland-protocols/fake-input.xml; wayland-scanner client-header $X fake.h; wayland-scanner private-code $X fakep.c; gcc -o fake fake.c fakep.c -lwayland-client || exit 1
cat > $HOME/in.sh <<'S'
kwin_wayland --virtual $ARGS --socket wayland-9 --no-lockscreen > $HOME/kwin.log 2>&1 & K=$!
sleep 6; export WAYLAND_DISPLAY=wayland-9 XDG_SESSION_TYPE=wayland XDG_CURRENT_DESKTOP=KDE QT_QPA_PLATFORM=wayland
mkfifo $HOME/f; $HERE/fake < $HOME/f > $HOME/fake.log 2>&1 & exec 9> $HOME/f
[ -n "$SHELL_TOO" ] && { plasmashell > $HOME/plasma.log 2>&1 & sleep 20; }
$APP > $HOME/log 2>&1 & sleep 16
shot() { python3 $HERE/grab.py $HOME/$1.png; }
m() { echo "m $1 $2" >&9; }; c() { echo "b 1 0" >&9; sleep .05; echo "b 0 0" >&9; }; esc() { echo "k 1 1" >&9; sleep .05; echo "k 1 0" >&9; }
rec() { python3 $HERE/grab.py $HOME/$1 $2 > $HOME/$1.txt & F=$!; sleep 2; }
. $HERE/steps$R
S
timeout 240 dbus-run-session -- bash $HOME/in.sh > $HOME/session.log 2>&1
sed "s/^/STEP $R trace /" $HOME/trace; tail -5 $HOME/kwin.log | sed 's/^/STEP kwin /'; tail -4 $HOME/log | sed 's/^/STEP log /'; cat $HOME/fake.log | sed 's/^/STEP fake /'; grep -iE 'error|Traceback' $HOME/session.log | tail -5 | sed 's/^/STEP session /'
for r in a b; do [ -f $HOME/$r.txt ] && sed "s/^/STEP $R $r /" $HOME/$r.txt; done
for f in $HOME/*.png; do magick $f -resize '1300x>' -quality 60 $HOME/o.jpg; echo "FILE $R$(basename $f .png)"; base64 -w 3000 $HOME/o.jpg | sed 's/^/DATA /'; done
true
