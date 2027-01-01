//! Scrolling with a mouse's wheel. WebKit answers every notch, and every little step of a finer wheel, with a
//! tenth of a second's move from standing still to standing still, so the page stutters under a turning wheel.
//! Here the notches add up to one move that keeps its speed, and WebKit gets its piece for each picture, which
//! it follows at once, as it does a touchpad. The way per notch is WebKit's own.

use gtk::prelude::*;
use gtk::{gdk, glib};
use std::cell::{Cell, RefCell};
use std::rc::Rc;

/// How quickly it follows, per second: four fifths of the way in an eighth of a second.
const PULL: f64 = 24.0;

/// WebKit's pixels for a step of 1 from something that isn't a wheel.
const FINE: f64 = 40.0;

/// One direction: what's left to go, and how fast it's going.
#[derive(Clone, Copy, Default)]
struct Way {
    left: f64,
    speed: f64,
}

impl Way {
    fn add(&mut self, way: f64) {
        // Turned back: what was still to come isn't wanted any more.
        if way * self.left < 0.0 {
            *self = Self::default();
        }
        self.left += way;
    }

    /// The piece for this much time: a spring that doesn't swing.
    fn step(&mut self, seconds: f64) -> f64 {
        let (left, fade) = (self.left, (-PULL * seconds).exp());
        let push = PULL * left - self.speed;
        self.left = (left + push * seconds) * fade;
        self.speed = (self.speed + PULL * push * seconds) * fade;
        if self.left.abs() < 0.3 && self.speed.abs() < 15.0 {
            *self = Self::default();
        }
        left - self.left
    }

    fn done(&self) -> bool {
        self.left == 0.0
    }
}

#[derive(Default)]
struct Wheel {
    ways: Cell<[Way; 2]>,
    /// The last notch: where it was, and with which keys.
    notch: RefCell<Option<gdk::Event>>,
    /// The last step's time, while it's moving.
    last: Cell<Option<i64>>,
    /// What comes now is from here.
    own: Cell<bool>,
}

/// Main thread.
pub fn smooth(view: &impl IsA<gtk::Widget>) {
    let view = view.clone().upcast::<gtk::Widget>();
    let wheel = Rc::new(Wheel::default());
    view.connect_scroll_event(move |view, e| {
        let mouse = e.device().is_some_and(|_| e.source_device().is_some_and(|d| d.source() == gdk::InputSource::Mouse));
        if wheel.own.get() || !mouse || e.state().contains(gdk::ModifierType::CONTROL_MASK) || other_device(view).is_none() {
            return glib::Propagation::Proceed;
        }
        let (x, y) = match e.direction() {
            gdk::ScrollDirection::Up => (0.0, -1.0),
            gdk::ScrollDirection::Down => (0.0, 1.0),
            gdk::ScrollDirection::Left => (-1.0, 0.0),
            gdk::ScrollDirection::Right => (1.0, 0.0),
            _ => e.delta(),
        };
        let notch = |size: i32| (size.max(1) as f64).powf(2.0 / 3.0).floor();
        let mut ways = wheel.ways.get();
        ways[0].add(x * notch(view.allocated_width()));
        ways[1].add(y * notch(view.allocated_height()));
        wheel.ways.set(ways);
        *wheel.notch.borrow_mut() = Some((**e).clone());
        if wheel.last.get().is_none() && ways.iter().any(|w| !w.done()) {
            wheel.last.set(Some(glib::monotonic_time()));
            next(view.clone(), wheel.clone());
        }
        glib::Propagation::Stop
    });
}

/// Any device that isn't a mouse: WebKit follows the steps of one at once.
fn other_device(view: &gtk::Widget) -> Option<gdk::Device> {
    view.display().default_seat()?.keyboard().filter(|d| d.source() != gdk::InputSource::Mouse)
}

/// The next step, a picture after the last. (GTK's own clock for this limps: a picture in which nothing's
/// drawn lasts it a 60th of a second.)
fn next(view: gtk::Widget, wheel: Rc<Wheel>) {
    let Some(last) = wheel.last.get() else { return };
    let (step, now) = (crate::pace::picture(), glib::monotonic_time());
    // Late by more than a few: a hitch, which isn't made up for in one jump.
    let due = if now - last > 5 * step { now } else { last + step };
    let wait = std::time::Duration::from_micros((due - now).max(0) as u64 + 500);
    glib::timeout_add_local_full(std::time::Duration::from_millis(wait.as_millis() as u64), glib::Priority::HIGH, move || {
        wheel.last.set(Some(due));
        let mut ways = wheel.ways.get();
        let (x, y) = (ways[0].step(step as f64 / 1e6), ways[1].step(step as f64 / 1e6));
        wheel.ways.set(ways);
        wheel.send(&view, x / FINE, y / FINE, false);
        if ways.iter().any(|w| !w.done()) {
            next(view.clone(), wheel.clone());
        } else {
            wheel.last.set(None);
            // A wheel's step of nothing: for WebKit the finger's off the pad.
            wheel.send(&view, 0.0, 0.0, true);
        }
        glib::ControlFlow::Break
    });
}

impl Wheel {
    fn send(&self, view: &gtk::Widget, x: f64, y: f64, as_mouse: bool) {
        let Some(mut event) = self.notch.borrow().clone() else { return };
        if !as_mouse {
            event.set_source_device(other_device(view).as_ref());
        }
        // SAFETY: a copy of a scroll event, ours alone.
        unsafe {
            use glib::translate::ToGlibPtrMut;
            let any: *mut gdk::ffi::GdkEvent = event.to_glib_none_mut().0;
            let raw = any as *mut gdk::ffi::GdkEventScroll;
            (*raw).direction = gdk::ffi::GDK_SCROLL_SMOOTH;
            (*raw).delta_x = x;
            (*raw).delta_y = y;
            (*raw).time = (glib::monotonic_time() / 1000) as u32;
        }
        self.own.set(true);
        view.event(&event);
        self.own.set(false);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run(way: &mut Way, pictures: usize) -> Vec<f64> {
        (0..pictures).map(|_| way.step(1.0 / 165.0)).collect()
    }

    #[test]
    fn goes_all_the_way_and_stops() {
        let mut way = Way::default();
        way.add(92.0);
        let steps = run(&mut way, 100);
        assert!((steps.iter().sum::<f64>() - 92.0).abs() < 1e-9);
        assert!(way.done() && steps.iter().all(|s| *s >= 0.0));
        assert!(steps[..21].iter().sum::<f64>() > 0.75 * 92.0);
    }

    #[test]
    fn keeps_its_speed_between_notches() {
        let mut way = Way::default();
        let mut steps = vec![];
        for _ in 0..12 {
            way.add(92.0);
            steps.extend(run(&mut way, 13));
        }
        let rolling = &steps[65..];
        let (low, high) = rolling.iter().fold((f64::MAX, 0f64), |(l, h), s| (l.min(*s), h.max(*s)));
        assert!(low > 0.65 * high, "{low} to {high}");
    }

    #[test]
    fn turning_back_is_at_once() {
        let mut way = Way::default();
        way.add(500.0);
        run(&mut way, 5);
        way.add(-92.0);
        assert!(run(&mut way, 100).iter().all(|s| *s <= 0.0));
    }
}
