# Self-contained Node WebSocket room server

We are implementing online two-player Rooms using a self-contained Node + WebSocket server bundled in this repository rather than serverless peer-to-peer WebRTC. A lightweight authoritative server avoids WebRTC NAT/firewall failures across different networks, guarantees late-joining players receive consistent transformed Planet state, mirrors Messenger's Node/WebSocket architecture, and still falls back seamlessly to local solo play when no server is running.

## Considered Options

- **Peer-to-peer WebRTC (PeerJS / Trystero)**: Allows pure static hosting with no backend, but depends on third-party signaling relays and can fail behind strict symmetric NATs without a TURN server.
