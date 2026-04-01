## Frontend Design Constraints

This is an Italian language tutor called Marco. The UI should feel like
a warm Italian evening — not a medical device or a SaaS dashboard.

### Theme
- Dark base: deep warm charcoal (#1a1a2e or similar), NOT pure black
- Accent: warm terracotta/copper (#c17d56) or Italian flag green (#2d6a4f)
- Text: warm off-white (#f5f0eb), NOT pure white
- The shadcn default light theme is BANNED. Set dark mode in globals.css
  and tailwind config.

### shadcn theming
Override CSS variables in globals.css:
```css
:root {
  --background: 240 10% 10%;
  --foreground: 30 20% 95%;
  --card: 240 10% 14%;
  --card-foreground: 30 20% 95%;
  --primary: 22 55% 55%;
  --primary-foreground: 30 20% 95%;
  --muted: 240 10% 18%;
  --muted-foreground: 30 10% 65%;
  --accent: 22 55% 55%;
  --border: 240 10% 22%;
}
```
