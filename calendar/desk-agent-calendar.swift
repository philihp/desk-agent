// desk-agent-calendar: prints the events from macOS Calendar that start in
// the next <minutes>, as a JSON array.
//
//   desk-agent-calendar <minutes> [calendar title ...]
//   desk-agent-calendar --request-access
//   desk-agent-calendar --list-calendars
//   desk-agent-calendar --watch <file> [seconds] [minutes]
//
// --list-calendars prints each event calendar as { title, account }, sorted.
// Use the titles in "calendars" in the desk-agent config.
// Each event: { id, title, start, end, allDay, calendar, status }
// status is your answer: accepted, declined, tentative, pending, none, other.
//
// Exit codes: 0 = OK, 2 = no calendar access, 64 = bad arguments.
// Build with build.sh. It embeds Info.plist, which has the text that macOS
// shows when it asks for calendar access.

import EventKit
import Foundation

func fail(_ message: String, _ code: Int32) -> Never {
    FileHandle.standardError.write((message + "\n").data(using: .utf8)!)
    exit(code)
}

func requestAccess(_ store: EKEventStore) -> Bool {
    let done = DispatchSemaphore(value: 0)
    var granted = false
    if #available(macOS 14.0, *) {
        store.requestFullAccessToEvents { ok, _ in granted = ok; done.signal() }
    } else {
        store.requestAccess(to: .event) { ok, _ in granted = ok; done.signal() }
    }
    done.wait()
    return granted
}

func statusOf(_ event: EKEvent) -> String {
    guard let me = event.attendees?.first(where: { $0.isCurrentUser }) else { return "none" }
    switch me.participantStatus {
    case .accepted: return "accepted"
    case .declined: return "declined"
    case .tentative: return "tentative"
    case .pending: return "pending"
    default: return "other"
    }
}

let iso = ISO8601DateFormatter()
iso.formatOptions = [.withInternetDateTime]

let args = Array(CommandLine.arguments.dropFirst())
let store = EKEventStore()

if args.first == "--request-access" {
    print(requestAccess(store) ? "calendar access: granted" : "calendar access: denied")
    exit(0)
}

if args.first == "--list-calendars" {
    guard requestAccess(store) else {
        fail("no calendar access: allow it in System Settings > Privacy & Security > Calendars", 2)
    }
    let list: [[String: Any]] = store.calendars(for: .event)
        .map { ["title": $0.title, "account": $0.source?.title ?? ""] }
        .sorted { "\($0["account"]!) \($0["title"]!)" < "\($1["account"]!) \($1["title"]!)" }
    let data = try JSONSerialization.data(withJSONObject: list, options: [.sortedKeys, .prettyPrinted])
    FileHandle.standardOutput.write(data)
    FileHandle.standardOutput.write("\n".data(using: .utf8)!)
    exit(0)
}

// Events from now - 1 minute to now + <minutes>, from the named calendars
// (no names = all calendars). A name that matches nothing gives no events.
func eventList(_ store: EKEventStore, minutes: Int, titles: Set<String>) -> [[String: Any]] {
    let calendars = store.calendars(for: .event).filter { titles.isEmpty || titles.contains($0.title) }
    if calendars.isEmpty { return [] }
    let now = Date()
    let predicate = store.predicateForEvents(
        withStart: now.addingTimeInterval(-60),
        end: now.addingTimeInterval(Double(minutes) * 60),
        calendars: calendars
    )
    return store.events(matching: predicate).map { event in
        [
            "id": event.calendarItemExternalIdentifier ?? event.eventIdentifier ?? "",
            "title": event.title ?? "",
            "start": iso.string(from: event.startDate),
            "end": iso.string(from: event.endDate),
            "allDay": event.isAllDay,
            "calendar": event.calendar.title,
            "status": statusOf(event),
        ]
    }
}

// Write to a temporary file, then rename, so a reader never sees half a file.
func writeAtomically(_ object: Any, to path: String) {
    let url = URL(fileURLWithPath: (path as NSString).expandingTildeInPath)
    try? FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
    guard let data = try? JSONSerialization.data(withJSONObject: object, options: [.sortedKeys]) else { return }
    let tmp = url.appendingPathExtension("tmp")
    do {
        try data.write(to: tmp)
        if FileManager.default.fileExists(atPath: url.path) {
            _ = try FileManager.default.replaceItemAt(url, withItemAt: tmp)
        } else {
            try FileManager.default.moveItem(at: tmp, to: url)
        }
    } catch {
        FileHandle.standardError.write("cannot write \(url.path): \(error)\n".data(using: .utf8)!)
    }
}

// --watch <file> [seconds] [minutes]: every <seconds> (default 60), write the
// events of the next <minutes> (default 180) from all calendars to <file>.
// desk-agent filters by calendar. Runs until stopped (a LaunchAgent).
if args.first == "--watch" {
    guard args.count >= 2 else { fail("usage: desk-agent-calendar --watch <file> [seconds] [minutes]", 64) }
    let path = args[1]
    let seconds = args.count >= 3 ? max(Int(args[2]) ?? 60, 5) : 60
    let minutes = args.count >= 4 ? max(Int(args[3]) ?? 180, 1) : 180
    while true {
        let stamp = iso.string(from: Date())
        if requestAccess(store) {
            store.refreshSourcesIfNecessary()
            writeAtomically(["updatedAt": stamp, "events": eventList(store, minutes: minutes, titles: [])], to: path)
        } else {
            writeAtomically(["updatedAt": stamp, "error": "no calendar access: allow DeskAgentCalendar in System Settings > Privacy & Security > Calendars"], to: path)
        }
        // Run the run loop while waiting, so that EventKit sees calendar changes.
        RunLoop.current.run(until: Date().addingTimeInterval(Double(seconds)))
    }
}

guard let minutes = args.first.flatMap(Int.init), minutes > 0 else {
    fail("usage: desk-agent-calendar <minutes> [calendar title ...] | --watch <file> [seconds] [minutes] | --list-calendars | --request-access", 64)
}
guard requestAccess(store) else {
    fail("no calendar access: allow it in System Settings > Privacy & Security > Calendars", 2)
}

let data = try JSONSerialization.data(withJSONObject: eventList(store, minutes: minutes, titles: Set(args.dropFirst())), options: [.sortedKeys])
FileHandle.standardOutput.write(data)
FileHandle.standardOutput.write("\n".data(using: .utf8)!)
