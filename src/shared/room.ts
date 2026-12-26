// What a page's room (server/live/room.ts) and its clients (client/room.ts) say to each other besides the Yjs protocol.

/** Close code: the client's local copy belongs to an older incarnation of the room. The reason is the hash of the last body saved from that one. */
export const STALE_COPY = 4409
/** Close code: the deployment is read-only. */
export const ROOM_READ_ONLY = 4503
/** Message, followed by the hash of the body the database now holds. */
export const SAVED = 'saved:'
