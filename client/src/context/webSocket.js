import { createContext, useContext } from 'react';

// Shared by WebSocketProvider (WebSocketContext.jsx) and useWebSockets.
export const WebSocketContext = createContext(null);

export const useWebSockets = () => useContext(WebSocketContext);
