// vite.config.ts
import { defineConfig } from "file:///home/NomerChess/tacticforge/node_modules/vite/dist/node/index.js";
import react from "file:///home/NomerChess/tacticforge/node_modules/@vitejs/plugin-react/dist/index.js";
import tailwindcss from "file:///home/NomerChess/tacticforge/node_modules/tailwindcss/lib/index.js";
import autoprefixer from "file:///home/NomerChess/tacticforge/node_modules/autoprefixer/lib/autoprefixer.js";
var vite_config_default = defineConfig({
  plugins: [react()],
  css: {
    postcss: {
      plugins: [tailwindcss({ content: ["./index.html", "./src/**/*.{ts,tsx}"] }), autoprefixer()]
    }
  },
  server: {
    host: true,
    proxy: { "/socket.io": { target: "http://localhost:3001", ws: true, changeOrigin: true } }
  },
  worker: { format: "es" }
});
export {
  vite_config_default as default
};
//# sourceMappingURL=data:application/json;base64,ewogICJ2ZXJzaW9uIjogMywKICAic291cmNlcyI6IFsidml0ZS5jb25maWcudHMiXSwKICAic291cmNlc0NvbnRlbnQiOiBbImNvbnN0IF9fdml0ZV9pbmplY3RlZF9vcmlnaW5hbF9kaXJuYW1lID0gXCIvaG9tZS9Ob21lckNoZXNzL3RhY3RpY2ZvcmdlXCI7Y29uc3QgX192aXRlX2luamVjdGVkX29yaWdpbmFsX2ZpbGVuYW1lID0gXCIvaG9tZS9Ob21lckNoZXNzL3RhY3RpY2ZvcmdlL3ZpdGUuY29uZmlnLnRzXCI7Y29uc3QgX192aXRlX2luamVjdGVkX29yaWdpbmFsX2ltcG9ydF9tZXRhX3VybCA9IFwiZmlsZTovLy9ob21lL05vbWVyQ2hlc3MvdGFjdGljZm9yZ2Uvdml0ZS5jb25maWcudHNcIjtpbXBvcnQgeyBkZWZpbmVDb25maWcgfSBmcm9tICd2aXRlJztcbmltcG9ydCByZWFjdCBmcm9tICdAdml0ZWpzL3BsdWdpbi1yZWFjdCc7XG5pbXBvcnQgdGFpbHdpbmRjc3MgZnJvbSAndGFpbHdpbmRjc3MnO1xuaW1wb3J0IGF1dG9wcmVmaXhlciBmcm9tICdhdXRvcHJlZml4ZXInO1xuZXhwb3J0IGRlZmF1bHQgZGVmaW5lQ29uZmlnKHtcbiAgcGx1Z2luczogW3JlYWN0KCldLFxuICBjc3M6IHtcbiAgICBwb3N0Y3NzOiB7XG4gICAgICBwbHVnaW5zOiBbdGFpbHdpbmRjc3MoeyBjb250ZW50OiBbJy4vaW5kZXguaHRtbCcsICcuL3NyYy8qKi8qLnt0cyx0c3h9J10gfSksIGF1dG9wcmVmaXhlcigpXSxcbiAgICB9LFxuICB9LFxuICBzZXJ2ZXI6IHtcbiAgICBob3N0OiB0cnVlLFxuICAgIHByb3h5OiB7ICcvc29ja2V0LmlvJzogeyB0YXJnZXQ6ICdodHRwOi8vbG9jYWxob3N0OjMwMDEnLCB3czogdHJ1ZSwgY2hhbmdlT3JpZ2luOiB0cnVlIH0gfSxcbiAgfSxcbiAgd29ya2VyOiB7IGZvcm1hdDogJ2VzJyB9LFxufSk7Il0sCiAgIm1hcHBpbmdzIjogIjtBQUFzUSxTQUFTLG9CQUFvQjtBQUNuUyxPQUFPLFdBQVc7QUFDbEIsT0FBTyxpQkFBaUI7QUFDeEIsT0FBTyxrQkFBa0I7QUFDekIsSUFBTyxzQkFBUSxhQUFhO0FBQUEsRUFDMUIsU0FBUyxDQUFDLE1BQU0sQ0FBQztBQUFBLEVBQ2pCLEtBQUs7QUFBQSxJQUNILFNBQVM7QUFBQSxNQUNQLFNBQVMsQ0FBQyxZQUFZLEVBQUUsU0FBUyxDQUFDLGdCQUFnQixxQkFBcUIsRUFBRSxDQUFDLEdBQUcsYUFBYSxDQUFDO0FBQUEsSUFDN0Y7QUFBQSxFQUNGO0FBQUEsRUFDQSxRQUFRO0FBQUEsSUFDTixNQUFNO0FBQUEsSUFDTixPQUFPLEVBQUUsY0FBYyxFQUFFLFFBQVEseUJBQXlCLElBQUksTUFBTSxjQUFjLEtBQUssRUFBRTtBQUFBLEVBQzNGO0FBQUEsRUFDQSxRQUFRLEVBQUUsUUFBUSxLQUFLO0FBQ3pCLENBQUM7IiwKICAibmFtZXMiOiBbXQp9Cg==
