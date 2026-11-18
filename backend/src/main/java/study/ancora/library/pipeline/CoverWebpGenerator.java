package study.ancora.library.pipeline;

import java.awt.Color;
import java.awt.Font;
import java.awt.FontMetrics;
import java.awt.Graphics2D;
import java.awt.RenderingHints;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import javax.imageio.ImageIO;
import org.springframework.stereotype.Component;

/**
 * Genera copertine WebP larghe al massimo 400 px (F-12, NF-23).
 * Se il documento non possiede un'immagine di copertina, genera una copertina
 * tipografica nei colori "Carta e inchiostro" (#1F3A5F e #F2B544).
 */
@Component
public class CoverWebpGenerator {

    public static final int MAX_COVER_WIDTH = 400;
    private static final int GENERATED_WIDTH = 360;
    private static final int GENERATED_HEIGHT = 540;

    public byte[] toWebpCover(BufferedImage sourceOrNull, String title, String author, String formatBadge) {
        BufferedImage prepared = sourceOrNull != null
                ? scaleDownToMaxWidth(sourceOrNull, MAX_COVER_WIDTH)
                : renderTypographicCover(title, author, formatBadge);

        try (ByteArrayOutputStream baos = new ByteArrayOutputStream()) {
            boolean written = ImageIO.write(prepared, "webp", baos);
            if (!written || baos.size() < 12) {
                throw new IllegalStateException("Codec ImageIO WebP non disponibile");
            }
            return baos.toByteArray();
        } catch (IOException ex) {
            throw new IllegalStateException("Errore durante la codifica della copertina WebP", ex);
        }
    }

    static BufferedImage scaleDownToMaxWidth(BufferedImage src, int maxWidth) {
        int srcW = Math.max(1, src.getWidth());
        int srcH = Math.max(1, src.getHeight());
        int targetW = Math.min(srcW, maxWidth);
        int targetH = Math.max(1, (int) Math.round((double) srcH * targetW / srcW));

        BufferedImage rgb = new BufferedImage(targetW, targetH, BufferedImage.TYPE_INT_RGB);
        Graphics2D g = rgb.createGraphics();
        try {
            g.setRenderingHint(RenderingHints.KEY_INTERPOLATION, RenderingHints.VALUE_INTERPOLATION_BILINEAR);
            g.setRenderingHint(RenderingHints.KEY_RENDERING, RenderingHints.VALUE_RENDER_QUALITY);
            g.setColor(new Color(0xFA, 0xF8, 0xF3));
            g.fillRect(0, 0, targetW, targetH);
            g.drawImage(src, 0, 0, targetW, targetH, null);
        } finally {
            g.dispose();
        }
        return rgb;
    }

    static BufferedImage renderTypographicCover(String title, String author, String formatBadge) {
        BufferedImage img = new BufferedImage(GENERATED_WIDTH, GENERATED_HEIGHT, BufferedImage.TYPE_INT_RGB);
        Graphics2D g = img.createGraphics();
        try {
            g.setRenderingHint(RenderingHints.KEY_TEXT_ANTIALIASING, RenderingHints.VALUE_TEXT_ANTIALIAS_ON);
            g.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON);

            // Sfondo blu inchiostro #1F3A5F
            g.setColor(new Color(0x1F, 0x3A, 0x5F));
            g.fillRect(0, 0, GENERATED_WIDTH, GENERATED_HEIGHT);

            // Badge formato in alto a sinistra
            if (formatBadge != null && !formatBadge.isBlank()) {
                g.setColor(new Color(255, 255, 255, 40));
                g.fillRoundRect(28, 28, 76, 28, 10, 10);
                g.setColor(Color.WHITE);
                g.setFont(new Font(Font.SANS_SERIF, Font.BOLD, 13));
                g.drawString(formatBadge.toUpperCase(), 40, 47);
            }

            // Linea sottolineatura ambra #F2B544
            g.setColor(new Color(0xF2, 0xB5, 0x44));
            g.fillRoundRect(28, GENERATED_HEIGHT - 44, GENERATED_WIDTH - 56, 6, 6, 6);

            // Autore
            if (author != null && !author.isBlank()) {
                g.setColor(new Color(0xC9, 0xD5, 0xE6));
                g.setFont(new Font(Font.SANS_SERIF, Font.PLAIN, 16));
                String trimmedAuthor = author.length() > 34 ? author.substring(0, 33) + "…" : author;
                g.drawString(trimmedAuthor, 28, GENERATED_HEIGHT - 64);
            }

            // Titolo su più righe in basso
            String safeTitle = (title == null || title.isBlank()) ? "Documento" : title.trim();
            g.setColor(new Color(0xF2, 0xB5, 0x44));
            Font titleFont = new Font(Font.SERIF, Font.BOLD, 28);
            g.setFont(titleFont);
            List<String> lines = wrapLines(safeTitle, g.getFontMetrics(titleFont), GENERATED_WIDTH - 56, 4);

            int baseY = GENERATED_HEIGHT - 104 - ((lines.size() - 1) * 34);
            for (int i = 0; i < lines.size(); i++) {
                g.drawString(lines.get(i), 28, baseY + (i * 34));
            }
        } finally {
            g.dispose();
        }
        return img;
    }

    private static List<String> wrapLines(String text, FontMetrics fm, int maxWidth, int maxLines) {
        String[] words = text.split("\\s+");
        List<String> lines = new ArrayList<>();
        StringBuilder current = new StringBuilder();

        for (String word : words) {
            String candidate = current.isEmpty() ? word : current + " " + word;
            if (fm.stringWidth(candidate) <= maxWidth || current.isEmpty()) {
                current.setLength(0);
                current.append(candidate);
            } else {
                lines.add(current.toString());
                current.setLength(0);
                current.append(word);
                if (lines.size() == maxLines - 1) {
                    break;
                }
            }
        }
        if (!current.isEmpty() && lines.size() < maxLines) {
            String last = current.toString();
            if (fm.stringWidth(last) > maxWidth && last.length() > 16) {
                last = last.substring(0, 16) + "…";
            }
            lines.add(last);
        }
        return lines;
    }
}
