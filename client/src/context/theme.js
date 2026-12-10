import { createContext, useContext } from 'react';

// Shared by ThemeProvider (ThemeContext.jsx) and useTheme.
export const ThemeContext = createContext(null);

export const useTheme = () => {
    const context = useContext(ThemeContext);
    if (!context) throw new Error('useTheme must be used within a ThemeProvider');
    return context;
};
