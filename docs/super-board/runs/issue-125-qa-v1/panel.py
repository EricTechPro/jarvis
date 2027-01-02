"""Compile the shell's placement and focus decisions with recorded window calls."""
import subprocess
import tempfile
from pathlib import Path

source = Path("showcase/tauri/src-tauri/src/main.rs").read_text()


def section(start, end):
    return source.split(start, 1)[1].split(end, 1)[0]


program = """
use std::sync::atomic::{AtomicBool, Ordering};
use std::cell::Cell;
""" + section("// Wide enough for the sidebar beside a page as roomy as the old one-column panel.", "fn set_panel_large") + """
mod tauri {
    pub struct LogicalSize;
    impl LogicalSize { pub fn new(x:f64,y:f64)->(f64,f64){(x,y)} }
}
struct Size { width:u32, height:u32 }
#[derive(Default)]
struct Window {
    size: Cell<(f64,f64)>,
    position: Cell<(f64,f64)>,
    minimum: Cell<Option<(f64,f64)>>,
    resizable: Cell<bool>,
}
impl Window {
    fn scale_factor(&self)->Option<f64>{Some(1.)}
    fn inner_size(&self)->Option<Size>{
        let (x,y)=self.size.get();
        Some(Size{width:x as u32,height:y as u32})
    }
    fn set_min_size(&self,size:Option<(f64,f64)>){ self.minimum.set(size); }
    fn set_resizable(&self,on:bool){self.resizable.set(on);}
}
fn set_panel_size(w:&Window,x:f64,y:f64,_:f64){w.size.set((x.round(),y.round()));}
fn set_panel_position(w:&Window,x:f64,y:f64,_:f64){w.position.set((x.round(),y.round()));}
fn place(w:&Window,aw:f64,ah:f64,s:f64)->bool{
    let (ax,ay)=(0.,0.);
    let icon=Some((1590.,0.,20.,24.));
""" + section("fn place_panel(", "\n}").split("wa.size.height as f64);", 1)[1] + """
}
fn toggle(w:&Window,on:bool){
""" + section("fn set_panel_large(app: &AppHandle, on: bool) {", "    if let Some(w)") + """
""" + section("fn set_panel_large(", 'hide_panel(app, "mode");').split("get_webview_window(PANEL_LABEL) {")[1].replace("None::<tauri::LogicalSize<f64>>", "None") + """
}
#[test]
fn placement(){
    let w=Window::default();
    toggle(&w,true);
    assert!(w.resizable.get());
    place(&w,1920.,1080.,1.);
    assert_eq!(w.size.get(),(1344.,756.));
    assert_eq!(w.position.get(),(288.,162.));
    w.size.set((1000.,620.));
    toggle(&w,true);
    place(&w,1920.,1080.,1.);
    assert_eq!(w.size.get(),(1000.,620.));
    assert_eq!(w.position.get(),(460.,230.));
    place(&w,375.,667.,1.);
    assert_eq!(w.size.get(),(359.,620.));
    toggle(&w,false);
    assert!(!w.resizable.get());
    assert_eq!(w.minimum.get(),None);
    place(&w,1920.,1080.,1.);
    assert_eq!(w.size.get(),(560.,560.));
    assert_eq!(w.position.get(),(1320.,30.));
    toggle(&w,true);
    place(&w,1024.,768.,1.);
    assert_eq!(w.size.get(),(717.,560.));
}
fn action(large:bool,down:bool,cx:f64,cy:f64,k:f64)-> &'static str {
    let p=Point{x:100.*k,y:100.*k};
    let z=Size{width:(800.*k) as u32,height:(600.*k) as u32};
    struct Point{x:f64,y:f64}
    let left_button_down=||down;
    let app2=();
    let result=Cell::new("no action");
    struct Focus<'a>(&'a Cell<&'static str>);
    impl Focus<'_>{fn set_focus(&self){self.0.set("focus");}}
    let w=Focus(&result);
    let panel_blurred=|_:&()|result.set("hide");
    let panel_blurred_on_release=|_|{
        let near={
""" + section("(Some((cx, cy)), Ok(p), Ok(z)) => {", "                }") + """
        };
        if near {
""" + section("            if near {", "\n        });") + """
    };
    let panel_blurred=|_:&()|result.set("immediate hide");
""" + section("if let tauri::WindowEvent::Focused(false) = e {", "\n                        }").replace("PANEL_LARGE.load(Ordering::SeqCst)", "large") + """
    result.get()
}
#[test]
fn resize(){
    for k in [1.,2.] {
        for (x,y) in [(84.,400.),(916.,400.),(500.,84.),(500.,716.)] {
            assert_eq!(action(true,true,x,y,k),"focus");
        }
        assert_eq!(action(true,true,917.,400.,k),"hide");
        assert_eq!(action(false,true,900.,400.,k),"immediate hide");
        assert_eq!(action(true,false,900.,400.,k),"immediate hide");
    }
}
"""
with tempfile.TemporaryDirectory() as tmp:
    src = Path(tmp) / "panel.rs"
    src.write_text(program)
    binary = src.with_suffix("")
    subprocess.run(["rustc", "--edition=2021", "--test", src, "-o", binary], check=True)
    subprocess.run([binary], check=True)
