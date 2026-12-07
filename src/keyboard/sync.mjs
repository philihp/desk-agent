// Sends the local time to every connected keyboard. I/O only.
// Each sync opens the device, writes one report, and closes it again, so the
// agent keeps working when you unplug the keyboard, sleep the Mac, or change
// the time zone.
import { isKeyboardRawHid, timePacket } from './time-packet.mjs'

const writeTo = (HID, packet) => ({ path }) => {
  const device = new HID.HID(path)
  try {
    device.write(packet)
  } finally {
    device.close()
  }
}

const tryEach = (log, send) => (device) => {
  try {
    send(device)
  } catch (error) {
    log(`keyboard: sync failed for ${device.path}: ${error.message}`)
  }
}

export const syncKeyboards = (HID, log) => (date) =>
  HID.devices()
    .filter(isKeyboardRawHid)
    .forEach(tryEach(log, writeTo(HID, timePacket(date))))
