import { TRIAL_NO_DEPTH_SCREEN, type TrialEvent } from '../src/lib/trial-contract.ts';

export const trialHost = 'tests.thesciclub.com';
/** Which site a visit was on. Both report to one project, so every chart must filter by env. */
export interface AnalyticsSite {
  env: 'tests' | 'live';
  host: string;
}
export const testsSite: AnalyticsSite = { env: 'tests', host: trialHost };
export const variantKey = 'trial-events-label';
export const tipsKey = 'trial-events-tip';
interface CaptureSettings {
  survey?: { id: string; question: string };
  // Only files from the deployment manifest can appear in an error report.
  scripts: ReadonlySet<string>;
  qa: boolean;
  site?: AnalyticsSite;
}

// Only called after validTrialBatch. Build a new capture payload instead of
// accepting a PostHog payload from the browser.
export function captureEvent(input: TrialEvent, settings: CaptureSettings) {
  const { screen, distinct_id, session_id, occurred_at, event_id } = input;
  const { env, host } = settings.site ?? testsSite;
  const url = `https://${host}${screen}`;
  const member = distinct_id.startsWith('m_');
  const properties: Record<string, unknown> = {
    $session_id: session_id,
    $process_person_profile: member,
    $geoip_disable: true,
    $ip: '127.0.0.1',
    env,
    schema_version: 1,
    qa: settings.qa,
    member,
    platform: input.platform,
    device: input.device,
    viewport_band: input.viewport_band,
    release: input.release,
    app_version: input.app_version,
    $device_type:
      input.device === 'phone' ? 'Mobile' : input.device === 'tablet' ? 'Tablet' : 'Desktop',
    $host: host,
  };
  if (screen !== '/other') {
    properties.$current_url = url;
    properties.$pathname = screen;
  }
  let event: string = input.event;
  switch (input.event) {
    case '$pageview':
      properties.$pageview_id = event_id;
      properties.referrer_class = input.properties.referrer_class;
      properties.$prev_pageview_pathname = input.properties.prev_screen;
      break;
    case '$pageleave': {
      const p = input.properties;
      properties.$prev_pageview_id = p.pageview_id;
      properties.$prev_pageview_pathname = screen;
      properties.$prev_pageview_duration = p.visible_ms / 1000;
      properties.visible_ms = p.visible_ms;
      // A page still open from before this rule sends Peers' depth: it stops here.
      if (screen === TRIAL_NO_DEPTH_SCREEN || p.scroll_depth_pct === undefined) break;
      properties.scroll_depth_pct = p.scroll_depth_pct;
      properties.$prev_pageview_max_content_percentage = p.scroll_depth_pct / 100;
      if (p.max_content_px !== undefined) properties.$prev_pageview_max_content = p.max_content_px;
      if (p.max_scroll_px !== undefined) {
        properties.$prev_pageview_max_scroll = p.max_scroll_px;
        properties.$viewport_width = p.viewport_width;
        properties.$viewport_height = p.viewport_height;
      }
      break;
    }
    case '$$heatmap':
      properties.$viewport_width = input.properties.width;
      properties.$viewport_height = input.properties.height;
      properties.$heatmap_data = {
        [url]: input.properties.points.map(({ x, y, type, target_fixed }) => ({
          x,
          y,
          type,
          target_fixed,
        })),
      };
      break;
    case '$autocapture': {
      const control = input.properties.control_id;
      properties.$event_type = 'click';
      properties.control_id = control;
      properties.$elements = [{ tag_name: 'button', 'attr__data-trial-control': control }];
      break;
    }
    case '$feature_flag_called':
      properties.$feature_flag = variantKey;
      properties.$feature_flag_response = input.properties.variant;
      properties[`$feature/${variantKey}`] = input.properties.variant;
      break;
    case 'trial_survey': {
      if (!settings.survey) return null;
      const answer = input.properties.answer;
      properties.$survey_id = settings.survey.id;
      properties.$survey_iteration = 1;
      if (answer === 'shown' || answer === 'dismissed') event = `survey ${answer}`;
      else {
        event = 'survey sent';
        properties.$survey_submission_id = event_id;
        properties.$survey_completed = true;
        properties[`$survey_response_${settings.survey.question}`] =
          answer === 'yes' ? 'Yes' : 'No';
      }
      break;
    }
    case '$exception': {
      const { code, frame } = input.properties;
      const [file, line, col] = frame?.split(':') ?? [];
      const stacktrace =
        file && settings.scripts.has(file)
          ? {
              type: 'raw',
              frames: [
                {
                  platform: 'web:javascript',
                  function: '?',
                  filename: file,
                  lineno: Number(line),
                  colno: Number(col),
                  in_app: true,
                },
              ],
            }
          : undefined;
      properties.$exception_list = [{ type: code, value: code, stacktrace }];
      break;
    }
    case 'screen_ready':
      properties.ms = input.properties.ms;
      break;
    case '$web_vitals':
      properties.metric = input.properties.metric;
      properties.value = input.properties.value;
      properties[`$web_vitals_${input.properties.metric}_value`] = input.properties.value;
      break;
  }
  return { event, distinct_id, uuid: event_id, timestamp: occurred_at, properties };
}
