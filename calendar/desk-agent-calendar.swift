// desk-agent-calendar: prints the events from macOS Calendar that start in
// the next <minutes>, as a JSON array.
//
//   desk-agent-calendar <minutes> [calendar title ...]
//   desk-agent-calendar --request-access
//   desk-agent-calendar --list-calendars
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

guard let minutes = args.first.flatMap(Int.init), minutes > 0 else {
    fail("usage: desk-agent-calendar <minutes> [calendar title ...] | --list-calendars | --request-access", 64)
}
guard requestAccess(store) else {
    fail("no calendar access: allow it in System Settings > Privacy & Security > Calendars", 2)
}

let wanted = Set(args.dropFirst())
let calendars = store.calendars(for: .event).filter { wanted.isEmpty || wanted.contains($0.title) }
let now = Date()
let predicate = store.predicateForEvents(
    withStart: now.addingTimeInterval(-60),
    end: now.addingTimeInterval(Double(minutes) * 60),
    calendars: calendars.isEmpty ? nil : calendars
)

let events: [[String: Any]] = store.events(matching: predicate).map { event in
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

let data = try JSONSerialization.data(withJSONObject: events, options: [.sortedKeys])
FileHandle.standardOutput.write(data)
FileHandle.standardOutput.write("\n".data(using: .utf8)!)
