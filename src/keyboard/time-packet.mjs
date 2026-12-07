// Pure functions that build the Raw HID time report for the keyboard.
// Report: 'T', hour (0-23), minute, second, ms high byte, ms low byte, then zeros.
// Moved from gmmk-philihp-keyboard-firmware/host without changes.

export const REPORT_LENGTH = 32
export const TIME_COMMAND = 0x54
export const RAW_HID = { vendorId: 0x320f, productId: 0x5044, usagePage: 0xff60, usage: 0x61 }

export const timeFields = (date) => ({
  hour: date.getHours(),
  minute: date.getMinutes(),
  second: date.getSeconds(),
  ms: date.getMilliseconds(),
})

export const timeBytes = ({ hour, minute, second, ms }) => [TIME_COMMAND, hour, minute, second, ms >> 8, ms & 0xff]

export const padTo = (length) => (bytes) => Array.from({ length }, (_, i) => bytes[i] ?? 0)

// node-hid needs a leading report ID of 0 for devices without report IDs.
export const withReportId = (bytes) => [0x00, ...bytes]

export const timePacket = (date) => withReportId(padTo(REPORT_LENGTH)(timeBytes(timeFields(date))))

export const isKeyboardRawHid = (device) =>
  Object.entries(RAW_HID).every(([key, value]) => device[key] === value)
