package com.edutu.com.widgets

import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.Context
import android.view.View
import android.widget.RemoteViews
import com.edutu.com.R
import org.json.JSONArray
import org.json.JSONObject

/**
 * "Top Matches" home-screen widget: the user's top live opportunities (match
 * %, title, organization, an urgency-coloured deadline chip) with the Edutu
 * logo as its only branding. Mirrors the iOS OpportunityWidget.
 *
 * Data path (self-contained, no extra Gradle deps, no JS bridge):
 *   Render only the current user's profile-checked list written by the app.
 *   Public opportunity feeds belong to the separate Trending widgets and must
 *   never be used as a Top Matches fallback.
 *
 * Sizes: compact poster, expanded hero, and a ranked-list layout for large
 * placements, mapped responsively from the widget's cell size.
 */
class EdutuWidgetProvider : AppWidgetProvider() {

  companion object {
    // The JS app writes its personalised, ranked list here (in the app's
    // documents dir, i.e. filesDir — the same path expo-file-system's
    // `Paths.document` maps to).
    // Versioned boundary: older builds wrote unsigned/public rows to the
    // legacy filename. Never upgrade those rows into Top Matches.
    private const val APP_ITEMS_FILE = "edutu_widget_top_matches_v2.json"


  }

  override fun onUpdate(
    context: Context,
    appWidgetManager: AppWidgetManager,
    appWidgetIds: IntArray
  ) {
    // Paint only the app-provided, profile-checked snapshot. A missing or
    // empty snapshot is authoritative: it means no current-user matches.
    render(context, appWidgetManager, appWidgetIds)
  }

  // Re-render a single widget when the user resizes it, so it can swap between
  // the compact / expanded / large-list layouts.
  override fun onAppWidgetOptionsChanged(
    context: Context,
    appWidgetManager: AppWidgetManager,
    appWidgetId: Int,
    newOptions: android.os.Bundle
  ) {
    render(context, appWidgetManager, intArrayOf(appWidgetId))
  }

  private fun render(
    context: Context,
    appWidgetManager: AppWidgetManager,
    appWidgetIds: IntArray
  ) {
    // Never fall back to a generic/public cache here. A stale or missing
    // profile-scoped snapshot is safer as an empty widget than as a misleading
    // “Top Matches” list for the wrong account.
    val appItems = readAppItems(context)
    val items = if (appItems != null && !appItems.isOlderThan(WidgetSupport.APP_ITEMS_TRUST_FOR_MS)) {
      appItems.items
    } else {
      JSONArray()
    }
    appWidgetIds.forEach { appWidgetId ->
      WidgetSupport.updateSafely(context, appWidgetManager, appWidgetId) { width, height ->
        buildViews(context, items, width, height)
      }
    }
  }

  /**
   * Choose readable content for each size supplied by the launcher.
   */
  private fun buildViews(context: Context, items: JSONArray, width: Int, height: Int): RemoteViews {
    if (items.length() == 0 && !WidgetSizing.useHero(width, height)) return emptyViews(context, height)
    return when {
      WidgetSizing.useHero(width, height) -> compactViews(context, items, height)
      height >= 240 -> largeViews(context, items, WidgetSizing.rows(height, 6, context.resources.configuration.fontScale))
      else -> expandedViews(context, items, height)
    }
  }

  private fun emptyViews(context: Context, height: Int): RemoteViews {
    val views = RemoteViews(context.packageName, R.layout.edutu_widget)
    val scale = context.resources.configuration.fontScale
    views.setInt(R.id.edutu_widget_title, "setMaxLines", WidgetSizing.titleLines(height, scale, 2))
    views.setViewVisibility(R.id.edutu_widget_subtitle, if (scale > 1.3f) View.GONE else View.VISIBLE)
    views.setViewVisibility(R.id.edutu_widget_match, if (scale > 1.3f) View.GONE else View.VISIBLE)
    views.setTextViewText(R.id.edutu_widget_title, context.getString(R.string.edutu_widget_title))
    views.setTextViewText(R.id.edutu_widget_subtitle, context.getString(R.string.edutu_widget_subtitle))
    views.setTextViewText(R.id.edutu_widget_match, context.getString(R.string.edutu_widget_pick))
    views.setTextViewText(R.id.edutu_widget_deadline, context.getString(R.string.edutu_widget_open_now))
    views.setOnClickPendingIntent(
      R.id.edutu_widget_root,
      WidgetSupport.deepLinkIntent(context, "edutu://opportunities")
    )
    return views
  }

  private fun compactViews(context: Context, items: JSONArray, height: Int): RemoteViews {
    val views = RemoteViews(context.packageName, R.layout.edutu_widget_compact)
    val hero = items.optJSONObject(0) ?: JSONObject()
    val deadlineRaw = hero.optString("deadline")
    val id = hero.optString("id")
    val scale = context.resources.configuration.fontScale
    views.setInt(R.id.edutu_widget_title, "setMaxLines", WidgetSizing.titleLines(height, scale, if (scale > 1.1f) 1 else 2))
    views.setViewVisibility(R.id.edutu_widget_deadline, if (scale > 1.1f) View.GONE else View.VISIBLE)
    views.setViewVisibility(R.id.edutu_widget_save, if (id.isBlank()) View.GONE else View.VISIBLE)
    if (id.isNotBlank()) {
      views.setContentDescription(R.id.edutu_widget_save, "Save " + hero.optString("title"))
      views.setOnClickPendingIntent(R.id.edutu_widget_save, WidgetSupport.deepLinkIntent(context, "edutu://widget-save?id=" + android.net.Uri.encode(id)))
    }
    views.setTextViewText(
      R.id.edutu_widget_title,
      hero.optString("title", context.getString(R.string.edutu_widget_title))
    )
    bindDeadlineChip(context, views, deadlineRaw)
    views.setOnClickPendingIntent(R.id.edutu_widget_root, WidgetSupport.opportunityLink(context, id))
    return views
  }

  private fun expandedViews(context: Context, items: JSONArray, height: Int): RemoteViews {
    val views = RemoteViews(context.packageName, R.layout.edutu_widget)
    val scale = context.resources.configuration.fontScale
    views.setInt(R.id.edutu_widget_title, "setMaxLines", WidgetSizing.titleLines(height, scale, 2))
    views.setViewVisibility(R.id.edutu_widget_subtitle, if (scale > 1.3f) View.GONE else View.VISIBLE)
    views.setViewVisibility(R.id.edutu_widget_match, if (scale > 1.3f) View.GONE else View.VISIBLE)
    val hero = items.optJSONObject(0) ?: JSONObject()
    val deadlineRaw = hero.optString("deadline")
    val match = hero.optInt("match", 0)
    val id = hero.optString("id")
    views.setTextViewText(
      R.id.edutu_widget_title,
      hero.optString("title", context.getString(R.string.edutu_widget_title))
    )
    views.setTextViewText(R.id.edutu_widget_subtitle, hero.optString("organization").ifEmpty { "Edutu" })
    bindDeadlineChip(context, views, deadlineRaw)
    views.setTextViewText(
      R.id.edutu_widget_match,
      if (match > 0) "$match% match" else context.getString(R.string.edutu_widget_pick)
    )
    views.setOnClickPendingIntent(R.id.edutu_widget_root, WidgetSupport.opportunityLink(context, id))
    if (id.isNotBlank()) {
      views.setViewVisibility(R.id.edutu_widget_save, View.VISIBLE)
      views.setContentDescription(R.id.edutu_widget_save, "Save " + hero.optString("title"))
      views.setOnClickPendingIntent(R.id.edutu_widget_save, WidgetSupport.deepLinkIntent(context, "edutu://widget-save?id=" + android.net.Uri.encode(id)))
    }
    return views
  }

  private fun bindDeadlineChip(context: Context, views: RemoteViews, deadlineRaw: String?) {
    views.setTextViewText(R.id.edutu_widget_deadline, WidgetSupport.formatDeadline(context, deadlineRaw))
    views.setInt(
      R.id.edutu_widget_deadline,
      "setBackgroundResource",
      WidgetSupport.chipBackgroundRes(deadlineRaw)
    )
  }

  /**
   * The ranked list — up to six opportunities, each its own tap target and
   * marked with the opportunity icon. Mirrors the iOS systemLarge widget.
   */
  private fun largeViews(context: Context, items: JSONArray, maxRows: Int): RemoteViews {
    val views = RemoteViews(context.packageName, R.layout.edutu_widget_large)
    views.setTextViewText(R.id.edutu_widget_header, context.getString(R.string.edutu_widget_radar))

    val rows = listOf(
      listOf(R.id.edutu_widget_r1, R.id.edutu_widget_r1_title, R.id.edutu_widget_r1_sub, R.id.edutu_widget_r1_deadline),
      listOf(R.id.edutu_widget_r2, R.id.edutu_widget_r2_title, R.id.edutu_widget_r2_sub, R.id.edutu_widget_r2_deadline),
      listOf(R.id.edutu_widget_r3, R.id.edutu_widget_r3_title, R.id.edutu_widget_r3_sub, R.id.edutu_widget_r3_deadline),
      listOf(R.id.edutu_widget_r4, R.id.edutu_widget_r4_title, R.id.edutu_widget_r4_sub, R.id.edutu_widget_r4_deadline),
      listOf(R.id.edutu_widget_r5, R.id.edutu_widget_r5_title, R.id.edutu_widget_r5_sub, R.id.edutu_widget_r5_deadline),
      listOf(R.id.edutu_widget_r6, R.id.edutu_widget_r6_title, R.id.edutu_widget_r6_sub, R.id.edutu_widget_r6_deadline)
    )

    val saveIds = listOf(R.id.edutu_widget_r1_save, R.id.edutu_widget_r2_save, R.id.edutu_widget_r3_save, R.id.edutu_widget_r4_save, R.id.edutu_widget_r5_save, R.id.edutu_widget_r6_save)
    for (i in rows.indices) {
      val (rowId, titleId, subId, deadlineId) = rows[i]
      val item = if (i < maxRows) items.optJSONObject(i) else null
      if (item == null) {
        views.setViewVisibility(rowId, View.GONE)
        continue
      }
      val deadlineRaw = item.optString("deadline")
      val organization = item.optString("organization").ifEmpty { "Edutu" }
      views.setViewVisibility(rowId, View.VISIBLE)
      views.setTextViewText(titleId, item.optString("title"))
      views.setTextViewText(subId, WidgetSupport.formatDeadline(context, deadlineRaw) + " · " + organization)
      views.setViewVisibility(deadlineId, View.GONE)
      views.setTextViewText(deadlineId, WidgetSupport.formatDeadline(context, deadlineRaw))
      views.setTextColor(deadlineId, WidgetSupport.urgencyTextColor(context, deadlineRaw))
      val opportunityId = item.optString("id")
      views.setContentDescription(saveIds[i], "Save " + item.optString("title"))
      views.setViewVisibility(saveIds[i], if (opportunityId.isBlank()) View.GONE else View.VISIBLE)
      views.setOnClickPendingIntent(saveIds[i], WidgetSupport.deepLinkIntent(context, "edutu://widget-save?id=" + android.net.Uri.encode(opportunityId)))
      views.setOnClickPendingIntent(rowId, WidgetSupport.opportunityLink(context, item.optString("id")))
    }

    views.setOnClickPendingIntent(
      R.id.edutu_widget_root,
      WidgetSupport.deepLinkIntent(context, "edutu://opportunities")
    )
    return views
  }

  /**
   * The personalised, ranked list the JS app wrote (via expo-file-system),
   * with expired items dropped. An empty, fresh file is returned as an
   * authoritative empty list so old rows can never reappear.
   */
  private fun readAppItems(context: Context): WidgetSupport.AppItems? {
    val parsed = WidgetSupport.readAppItemsFile(context, APP_ITEMS_FILE) ?: return null
    val fresh = JSONArray()
    for (i in 0 until parsed.items.length()) {
      val item = parsed.items.optJSONObject(i) ?: continue
      if (WidgetSupport.isExpired(item.optString("deadline"))) continue
      fresh.put(item)
    }
    return WidgetSupport.AppItems(fresh, parsed.syncedAt)
  }
}
