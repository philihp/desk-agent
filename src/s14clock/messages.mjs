// Planner actions -> MQTT messages for the S14Clock firmware (MQTT.md in the
// s14clock repo). Pure functions only.

import { reject, isNil, clamp, cond, propEq, T } from 'ramda'

const percent = (v) => (isNil(v) ? undefined : Math.round(clamp(0, 100, v) * 100) / 100)
const seconds = (v) => (isNil(v) ? undefined : Math.round(clamp(0, 86400, v)))

export const actionToMessage = (base) =>
  cond([
    [
      propEq('show', 'type'),
      ({ text, duration, transition }) => ({
        topic: `${base}/show`,
        payload: JSON.stringify(reject(isNil, { text: text.slice(0, 48), duration: seconds(duration), transition })),
      }),
    ],
    [
      propEq('quota', 'type'),
      ({ fiveHour, weekly, fiveHourResetsAt, duration }) => ({
        topic: `${base}/quota`,
        payload: JSON.stringify(reject(isNil, {
          five_hour: percent(fiveHour),
          weekly: percent(weekly),
          five_hour_resets_at: isNil(fiveHourResetsAt) ? undefined : Math.round(fiveHourResetsAt),
          duration: seconds(duration),
        })),
      }),
    ],
    [propEq('clear', 'type'), () => ({ topic: `${base}/clear`, payload: '' })],
    [T, (action) => { throw new Error(`unknown action: ${action?.type}`) }],
  ])

export const overrideTopic = (base) => `${base}/override`
export const messageTopic = (base) => `${base}/message`
export const statusTopic = (base) => `${base}/status`
