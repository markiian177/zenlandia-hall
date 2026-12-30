// У релізній збірці під Windows не відкривати консоль.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    zenlandia_hall_lib::run()
}
