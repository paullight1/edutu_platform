# Edutu design rules

Every agent must follow these rules when designing, implementing, or reviewing an Edutu interface.

## Color and surfaces

- Use semantic design tokens for colors. Never hard-code hex values in interface code.
- Never use gradients, glows, nested cards, or decorative pills.
- Use shadows only on floating surfaces, such as menus and popovers. Use one shadow per surface.
- Never put icons in rounded boxes. Use an icon when it helps the user recognize an action, state, or destination. Omit icons that merely repeat a label.

## Typography and copy

- Use regular and medium weights only. Never use bold.
- Use sentence case everywhere. Never style text in all caps.
- End complete sentences with a full stop.
- Remove eyebrow labels, subtitles that repeat the heading, and badges that serve no user need or explicit request.

## Navigation

- Show the global bottom bar on Home, Explore, My Plan, and More.
- Give detail views, focused lists, search deep links, forms, and checkout their own Back affordance. Keep the bottom safe area clear for the page’s content and actions.

## Motion and interaction

- Keep every interface animation under 300 ms. Exits must be faster than entrances. Never use bounce or overshoot.
- Scale buttons to 0.97 while pressed. Use a 100 ms press transition.
- Animate menu entry in 200 ms and menu exit in 140 ms.
- Move the keyboard focus highlight instantly. Reserve highlight gliding for mouse input.
- Respect the system reduced-motion setting.

## Verification

- Check the layout at 390 px wide.
- Check light and dark mode.
- Navigate with the keyboard. Check that focus stays visible, moves instantly, and follows the expected order.
