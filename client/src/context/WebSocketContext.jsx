import React, { useEffect, useMemo, useState } from 'react';
import { io } from 'socket.io-client';
import axios from '../api/axios';

const SOCKET_URL = import.meta.env.VITE_SOCKET_URL || 'http://localhost:5000';

import { WebSocketContext } from './webSocket';

export const WebSocketProvider = ({ user, children }) => {
    const [socket, setSocket] = useState(null);
    const [notifications, setNotifications] = useState([]);

    // Depend on the user id rather than the object, so an unrelated re-render
    // producing a new object reference does not tear down the connection.
    const userId = user?.id || user?._id;

    useEffect(() => {
        if (!userId) return;

        // The session cookie is invisible to page code and is not sent to the
        // socket origin, so ask the API for a 2-minute token. It is requested
        // again on every (re)connect, so an expired one is never reused.
        // The server authenticates it before allowing any room joins and derives
        // the personal room from it: no client-supplied user id.
        const newSocket = io(SOCKET_URL, {
            auth: (cb) => {
                axios.get('/auth/socket-token')
                    .then((res) => cb({ token: res.data.socketToken }))
                    .catch(() => cb({}));
            },
            transports: ['websocket', 'polling'],
        });

        newSocket.on('connect_error', (err) => {
            console.error('WebSocket connection refused:', err.message);
        });

        newSocket.on('notification', (data) => {
            setNotifications(prev => [data, ...prev]);
        });

        // Hand the socket to the app once it is connected (listeners and emits
        // made then work at once); the same socket is kept across reconnects.
        newSocket.on('connect', () => setSocket(newSocket));

        return () => {
            newSocket.off('notification');
            newSocket.close();
        };
    }, [userId]);

    const value = useMemo(
        () => ({ socket, notifications, setNotifications }),
        [socket, notifications]
    );

    return (
        <WebSocketContext.Provider value={value}>
            {children}
        </WebSocketContext.Provider>
    );
};
