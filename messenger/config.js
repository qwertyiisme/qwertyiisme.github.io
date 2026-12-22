// Public static chat relay. No separate backend server is required.
// Messages are published to a public MQTT-over-WebSocket broker and kept as
// retained messages for about 12 hours. Anyone who opens the site can read
// and write in this room. Change the room token in topicPrefix to start fresh.
window.MESSENGER_CONFIG = {
    brokerUrl: 'wss://broker.hivemq.com:8884/mqtt',
    topicPrefix: 'qwertyiisme/chat/12585d3724b9e0cd',
    historyHours: 12
};
