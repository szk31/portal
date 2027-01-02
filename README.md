# Portal

A customisable personal link portal built with vanilla JavaScript.

Portal lets you organise your frequently used websites into a customisable folder structure,  
with support for multiple profiles, custom icons, and wallpaper.

## Features

- Customisable links
  - Set display names, URLs, and icons.
  - Organise links into folders.
  - Reorder folders and links.
- Profiles
  - Maintain separate sets of links and folder structures.
  - Switch between profiles.
- Customisation
  - Custom site icons.
  - Custom wallpaper.
  - Wallpaper display modes and opacity settings.
- Data management
  - Automatic local persistence.
  - Export and import portal data using JSON.
  - Imported icons are restored when available.

## Storage

Portal uses browser storage to persist data locally.

| Data | Storage |
| --- | --- |
| Profiles, links and folder structure | IndexedDB |
| Site icons | IndexedDB |
| Wallpaper | IndexedDB |
| General settings | LocalStorage |

Profiles are independent of wallpaper settings.  
The wallpaper is shared across all profiles and is not included in profile exports.

Exported JSON files include links and folder structures.  
Site icons can optionally be included using the Include icons checkbox during export.  
During import, icons are restored automatically when included in the imported file.

## Compatibility

- Primarily designed for desktop use.
- Tested on Firefox and Chromium-based browsers.
- Safari and other browsers are not officially tested.

## Notes

- Changes are committed automatically.
- The displayed grid is refreshed when the Manager-Editor is closed.
- Data is stored locally in the browser. Clearing browser data may remove stored portal data.

## Planned Features

Features that are not implemented yet.

- (Editor) Cut and move nodes
- (Portal) Keyboard control
- (Setting) Custom font file
- (Editor) Support get icon from clipboard link

## Credits

- Icons: [Google Material Symbols](https://fonts.google.com/icons)