//! Sustituto para sistemas que no son Windows (solo para `cargo check` y
//! pruebas en Linux/macOS): no hay SMTC, así que nunca emite eventos.

use crate::media_model::{Cmd, Event};
use std::sync::mpsc::Receiver;

pub fn run(rx: Receiver<Cmd>, _emit: impl Fn(Event)) {
    while rx.recv().is_ok() {}
}
