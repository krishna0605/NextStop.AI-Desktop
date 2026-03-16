#[cfg(feature = "cpp")]
fn main() {
    let mut build = cc::Build::new();
    build
        .cpp(true)
        .static_crt(false)
        .file("src/esaxx.cpp")
        .include("src");

    let compiler = build.get_compiler();
    if !compiler.is_like_msvc() {
        build.flag("-std=c++11");
    }

    #[cfg(target_os = "macos")]
    build.flag("-stdlib=libc++");

    build.compile("esaxx");
}

#[cfg(not(feature = "cpp"))]
fn main() {}
