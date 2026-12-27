use serde::Serialize;

#[derive(Serialize, Debug, Clone, PartialEq)]
pub struct Stats {
    pub cpu_percent: Option<u8>,
    pub memory_percent: u8,
    pub memory_used_mb: u64,
    pub memory_total_mb: u64,
}

type Times = (u64, u64, u64);

pub fn cpu_percent(before: Times, after: Times) -> Option<u8> {
    let idle = after.0.checked_sub(before.0)?;
    let busy_and_idle = after.1.checked_sub(before.1)?.checked_add(after.2.checked_sub(before.2)?)?;
    if busy_and_idle == 0 || idle > busy_and_idle {
        return None;
    }
    Some(((busy_and_idle - idle) * 100 / busy_and_idle).min(100) as u8)
}

#[derive(Default)]
pub struct Sampler {
    last: Option<Times>,
}

impl Sampler {
    pub fn read(&mut self) -> Option<Stats> {
        let now = times()?;
        let cpu = self.last.and_then(|before| cpu_percent(before, now));
        self.last = Some(now);
        let (percent, total, available) = memory()?;
        let total_mb = total / (1024 * 1024);
        Some(Stats { cpu_percent: cpu, memory_percent: percent.min(100) as u8, memory_used_mb: total_mb.saturating_sub(available / (1024 * 1024)), memory_total_mb: total_mb })
    }
}

#[cfg(windows)]
fn times() -> Option<Times> {
    #[repr(C)]
    #[derive(Default, Clone, Copy)]
    struct FileTime {
        low: u32,
        high: u32,
    }
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GetSystemTimes(idle: *mut FileTime, kernel: *mut FileTime, user: *mut FileTime) -> i32;
    }
    let (mut idle, mut kernel, mut user) = (FileTime::default(), FileTime::default(), FileTime::default());
    // SAFETY: three valid, writable FILETIME-shaped structs that outlive the call.
    let ok = unsafe { GetSystemTimes(&mut idle, &mut kernel, &mut user) };
    let wide = |t: FileTime| (u64::from(t.high) << 32) | u64::from(t.low);
    (ok != 0).then(|| (wide(idle), wide(kernel), wide(user)))
}

#[cfg(windows)]
fn memory() -> Option<(u32, u64, u64)> {
    #[repr(C)]
    struct MemoryStatus {
        length: u32,
        load: u32,
        total_phys: u64,
        avail_phys: u64,
        total_page: u64,
        avail_page: u64,
        total_virtual: u64,
        avail_virtual: u64,
        avail_extended: u64,
    }
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GlobalMemoryStatusEx(status: *mut MemoryStatus) -> i32;
    }
    let mut status = MemoryStatus { length: std::mem::size_of::<MemoryStatus>() as u32, load: 0, total_phys: 0, avail_phys: 0, total_page: 0, avail_page: 0, total_virtual: 0, avail_virtual: 0, avail_extended: 0 };
    // SAFETY: a correctly sized struct with `length` set, valid for the call.
    let ok = unsafe { GlobalMemoryStatusEx(&mut status) };
    (ok != 0).then_some((status.load, status.total_phys, status.avail_phys))
}

#[cfg(not(windows))]
fn times() -> Option<Times> {
    None
}

#[cfg(not(windows))]
fn memory() -> Option<(u32, u64, u64)> {
    None
}

#[cfg(windows)]
pub fn set_taskbar_icon(window: isize) {
    const EXE_ICON: usize = 32512;
    const IMAGE_ICON: u32 = 1;
    const SHARED_DEFAULT_SIZE: u32 = 0x8040;
    const WM_SETICON: u32 = 0x80;
    const ICON_BIG: usize = 1;
    #[link(name = "user32")]
    unsafe extern "system" {
        fn LoadImageW(module: isize, name: usize, kind: u32, width: i32, height: i32, flags: u32) -> isize;
        fn SendMessageW(window: isize, message: u32, wparam: usize, lparam: isize) -> isize;
    }
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GetModuleHandleW(name: *const u16) -> isize;
    }
    unsafe {
        let icon = LoadImageW(GetModuleHandleW(std::ptr::null()), EXE_ICON, IMAGE_ICON, 0, 0, SHARED_DEFAULT_SIZE);
        if icon != 0 {
            SendMessageW(window, WM_SETICON, ICON_BIG, icon);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cpu_use_is_the_busy_share_of_the_time_that_passed() {
        assert_eq!(cpu_percent((100, 1000, 500), (400, 1600, 800)), Some(66));
        assert_eq!(cpu_percent((0, 0, 0), (50, 100, 100)), Some(75));
        assert_eq!(cpu_percent((0, 0, 0), (100, 100, 0)), Some(0));
        assert_eq!(cpu_percent((0, 0, 0), (0, 100, 100)), Some(100));
    }

    #[test]
    fn cpu_use_is_unknown_when_the_clock_did_not_move_or_went_back() {
        assert_eq!(cpu_percent((5, 5, 5), (5, 5, 5)), None);
        assert_eq!(cpu_percent((10, 10, 10), (5, 20, 20)), None);
        assert_eq!(cpu_percent((0, 0, 0), (500, 100, 100)), None);
    }

    #[cfg(windows)]
    #[test]
    fn the_machine_reports_plausible_numbers() {
        let mut sampler = Sampler::default();
        let first = sampler.read().unwrap();
        assert_eq!(first.cpu_percent, None);
        assert!(first.memory_total_mb > 256 && first.memory_used_mb <= first.memory_total_mb && first.memory_percent <= 100);
        std::thread::sleep(std::time::Duration::from_millis(300));
        assert!(sampler.read().unwrap().cpu_percent.is_none_or(|p| p <= 100));
    }
}
