// Names of the users who talk in Mumble -> text for the S14Clock. Pure.
//
// The deskagent plugin of Mumble (plugins/deskagent/deskagent.cpp in the
// Mumble repo, branch philihp) sends one UDP datagram for each change:
//   {"v":1,"talkers":["newest talker","older talker"]}
// While the list is not empty, it sends the list again each 2 seconds.

import { pipe, map, reject, isEmpty, join, slice, replace, toUpper, trim, is, all, tryCatch, always } from 'ramda'

export const MAX_TEXT = 24

// The clock shows upper case ASCII. `~` and `%` start a token on the clock.
export const clockName = pipe(
  (name) => name.normalize('NFKD'), // é -> e + accent; the accent goes with the next step
  replace(/[^\x20-\x7e]/g, ''),
  replace(/[~%]/g, ''),
  replace(/\s+/g, ' '),
  trim,
  toUpper,
)

// names (newest first) -> text of at most MAX_TEXT characters; '' = nobody.
export const talkText = pipe(map(clockName), reject(isEmpty), join(' + '), slice(0, MAX_TEXT), trim)

const validNames = (message) =>
  message?.v === 1 && is(Array, message.talkers) && all(is(String), message.talkers) ? message.talkers : undefined

// datagram (Buffer or string) -> names, or undefined when it is not a talkers message
export const parseTalkers = pipe(String, tryCatch(JSON.parse, always(undefined)), validNames)
