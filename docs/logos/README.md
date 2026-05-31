# Molly Logo Designs

This directory contains various logo designs for the Molly project.

## Logo Files

### SVG Logos (Recommended for production use)

1. **molly-logo.svg** - Full color cat face with gradient background
   - Use for: Main logo, splash screens, documentation headers
   - Size: 200x200px
   
2. **molly-logo-with-text.svg** - Logo with "Molly" text and subtitle
   - Use for: Website headers, README, presentations
   - Size: 800x200px
   
3. **molly-icon.svg** - Simplified icon with white cat silhouette
   - Use for: Favicons, app icons, small badges
   - Size: 200x200px
   
4. **molly-minimal.svg** - Minimal outline design with code elements
   - Use for: Dark backgrounds, developer tools, terminals
   - Size: 200x200px

### ASCII Art

5. **molly-ascii.txt** - Block letter ASCII art
   - Use for: Terminal splash screens, CLI headers
   
6. **molly-ascii-cat.txt** - Simple ASCII cat
   - Use for: Terminal output, text-based interfaces

## Color Palette

- Primary Gradient: `#667eea` → `#764ba2` (Purple to Blue)
- Cat Face: `#2d3748` (Dark Gray)
- Eyes: `#68d391` (Green)
- Nose: `#fc8181` (Pink)
- Text: `#718096` (Medium Gray)

## Usage Guidelines

### Recommended Uses

✅ **DO:**
- Use SVG logos for web and documentation
- Maintain aspect ratio when resizing
- Use on light or gradient backgrounds
- Keep minimum clear space around logo (1x logo height)

❌ **DON'T:**
- Distort or stretch the logo
- Change the colors without approval
- Use on busy or low-contrast backgrounds
- Add effects (shadows, outlines) to the logo

### Size Recommendations

- **Large (400px+)**: Full logo with text (molly-logo-with-text.svg)
- **Medium (200-400px)**: Standard logo (molly-logo.svg)
- **Small (50-200px)**: Icon only (molly-icon.svg)
- **Tiny (<50px)**: Minimal icon (molly-minimal.svg)

## File Formats

- **SVG**: Scalable Vector Graphics (recommended)
  - Infinite scalability without quality loss
  - Small file size
  - Can be styled with CSS
  
- **ASCII**: Plain text
  - Universal compatibility
  - Terminal-friendly
  - No special rendering required

## Converting to Other Formats

If you need PNG or other raster formats:

```bash
# Using ImageMagick
convert molly-logo.svg -resize 512x512 molly-logo-512.png

# Using Inkscape CLI
inkscape molly-logo.svg --export-type=png --export-width=512

# Using online tools
# - https://cloudconvert.com/svg-to-png
# - https://svgtopng.com/
```

## Brand Identity

The Molly logo represents:
- **Cat**: Friendly, intelligent, independent
- **Gradient**: Modern, technological, innovative
- **Green Eyes**: AI, awareness, intelligence
- **Clean Design**: Simplicity, elegance, professionalism

## Contact

For logo usage questions or custom variations, please contact the project maintainer.

---

*All logos are copyright © 2024 Molly Project. All rights reserved.*
