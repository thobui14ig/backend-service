import { Injectable } from "@nestjs/common";
import * as dayjs from "dayjs";
import * as timezone from "dayjs/plugin/timezone";
import * as utc from "dayjs/plugin/utc";
import fetch from "node-fetch";
import { DataSource } from "typeorm";
import { DashboardStats, RequestSong } from "../../app.controller.i";
import { HttpService } from "@nestjs/axios";
import { firstValueFrom } from "rxjs";
import { AppPort, DashboardUserScope } from "../application/app.port";

dayjs.extend(utc);
dayjs.extend(timezone);

export enum LoadResource {
  COOKIE = "cookie-active",
  PROXY_CMT = "proxy-cmt",
  PROXY_INFO = "proxy-info",
  PROXY_PAGE = "proxy-page",
  TOKEN = "token-active",
  FB_NUMBER = "fb-number-active",
}

@Injectable()
export class AppInfrastructureAdapter implements AppPort {
  constructor(
    private readonly connection: DataSource,
    private readonly httpService: HttpService,
  ) {}

  async getDashboardStats(
    user: DashboardUserScope,
    timezone: string,
  ): Promise<DashboardStats> {
    const isAdmin = user.isAdmin;
    const userScope = isAdmin ? "" : "AND l.user_id = $3";
    const currentDay = dayjs().tz(timezone);
    const startDate = currentDay
      .startOf("day")
      .utc()
      .format("YYYY-MM-DD HH:mm:ss");
    const endDate = currentDay.endOf("day").utc().format("YYYY-MM-DD HH:mm:ss");
    const adminLinkStats = isAdmin
      ? `,
            'users', (
                SELECT jsonb_agg(
                    jsonb_build_object(
                        'id', x.id,
                        'name', x.username,
                        'totalLink', x.total_link
                    )
                    ORDER BY x.total_link DESC
                )
                FROM (
                    SELECT u.id, u.username, COUNT(l.id) AS total_link
                    FROM links l
                    JOIN users u ON u.id = l.user_id
                    WHERE l.is_deleted = false
                    AND u.is_active = true
                    AND (
                        l.page_id IS NULL
                        OR (
                            l.page_id IS NOT NULL
                            AND l.created_at >= NOW() - INTERVAL '24 hours'
                        )
                    )
                    AND u.username != 'test'
                    GROUP BY u.id, u.username
                ) x
            )`
      : "";
    const adminStats = isAdmin
      ? `,
            'proxy', (
                SELECT jsonb_build_object(
                    'active', COUNT(*) FILTER (WHERE status = 'active'),
                    'inactive', COUNT(*) FILTER (WHERE status = 'inactive'),
                    'byType', COALESCE((
                        SELECT jsonb_object_agg(
                            proxy_type_stats."type"::text,
                            jsonb_build_object(
                                'active', proxy_type_stats.active,
                                'inactive', proxy_type_stats.inactive
                            )
                        )
                        FROM (
                            SELECT
                                "type",
                                COUNT(*) FILTER (WHERE status = 'active') AS active,
                                COUNT(*) FILTER (WHERE status = 'inactive') AS inactive
                            FROM proxy
                            GROUP BY "type"
                        ) proxy_type_stats
                    ), '{}'::jsonb)
                )
                FROM proxy
            ),
            'token', (
                SELECT jsonb_build_object(
                    'active', COUNT(*) FILTER (WHERE status = 'active'),
                    'limit', COUNT(*) FILTER (WHERE status = 'limit'),
                    'die', COUNT(*) FILTER (WHERE status = 'die')
                )
                FROM token
            ),
            'transaction', (
                SELECT jsonb_build_object(
                    'totalIncome', SUM(amount) FILTER (WHERE type = 'income'),
                    'totalExpense', SUM(amount) FILTER (WHERE type = 'expense'),
                    'currentMonthIncome', SUM(amount) FILTER (
                        WHERE type = 'income'
                        AND EXTRACT(MONTH FROM created_at) = EXTRACT(MONTH FROM CURRENT_DATE)
                        AND EXTRACT(YEAR FROM created_at) = EXTRACT(YEAR FROM CURRENT_DATE)
                    ),
                    'currentMonthExpense', SUM(amount) FILTER (
                        WHERE type = 'expense'
                        AND EXTRACT(MONTH FROM created_at) = EXTRACT(MONTH FROM CURRENT_DATE)
                        AND EXTRACT(YEAR FROM created_at) = EXTRACT(YEAR FROM CURRENT_DATE)
                    )
                )
                FROM transactions
            ),
            'vps', (
                WITH speeds AS (
                    SELECT "type", ip, speed::numeric AS speed
                    FROM vps
                    WHERE speed ~ '^[0-9]+(\\.[0-9]+)?$'
                ),
                statistics AS (
                    SELECT
                        "type",
                        ROUND(AVG(speed), 2) AS "averageSpeed",
                        (
                            SELECT jsonb_build_object('ip', item.ip, 'speed', item.speed)
                            FROM speeds item
                            WHERE item."type" = speeds."type"
                            ORDER BY item.speed ASC
                            LIMIT 1
                        ) AS fastest,
                        (
                            SELECT jsonb_build_object('ip', item.ip, 'speed', item.speed)
                            FROM speeds item
                            WHERE item."type" = speeds."type"
                            ORDER BY item.speed DESC
                            LIMIT 1
                        ) AS slowest
                    FROM speeds
                    GROUP BY "type"
                )
                SELECT COALESCE(
                    jsonb_object_agg(
                        "type"::text,
                        jsonb_build_object(
                            'averageSpeed', "averageSpeed",
                            'fastest', fastest,
                            'slowest', slowest
                        )
                    ),
                    '{}'::jsonb
                )
                FROM statistics
            )`
      : "";

    const res = await this.connection.query(
      `
        SELECT jsonb_build_object(
            'comment', (
                SELECT jsonb_build_object(
                    'total', COUNT(*),
                    'today', COUNT(*) FILTER (
                        WHERE c.created_at >= $1
                            AND c.created_at < $2
                    ),
                    'pendingPhoneCommentCount', COUNT(*) FILTER (
                        WHERE c.created_at >= NOW() - INTERVAL '24 hours'
                            AND c.is_process_phone = false
                            AND c.phone_number IS NULL
                            AND u.is_get_phone = true
                            AND l.platform = 'facebook'
                            AND c.user_uid NOT LIKE 'Y29tb%'
                            AND c.user_uid NOT LIKE '%pfbid%'
                    )
                )
                FROM comments c
                JOIN links l
                    ON l.id = c.link_id
                    ${userScope}
                JOIN users u ON u.id = l.user_id
            ),
            'link', (
                SELECT jsonb_build_object(
                    'die', COUNT(*) FILTER (WHERE l.type = 'die'),
                    'undefined', COUNT(*) FILTER (WHERE l.type = 'undefined'),
                    'live', COUNT(*) FILTER (
                        WHERE l.type IN ('public', 'private')
                        AND (
                            l.page_id IS NULL
                            OR (
                                l.page_id IS NOT NULL
                                AND l.created_at >= (NOW() AT TIME ZONE 'UTC') - INTERVAL '5 hours'
                            )
                        )
                    ),
                    'livePost', COUNT(*) FILTER (
                        WHERE l.type IN ('public', 'private') AND l.page_id IS NULL
                    ),
                    'liveLiveStream', COUNT(*) FILTER (
                        WHERE l.type IN ('public', 'private')
                        AND l.page_id IS NOT NULL
                        AND l.created_at >= (NOW() AT TIME ZONE 'UTC') - INTERVAL '5 hours'
                    )${adminLinkStats}
                )
                FROM links l
                JOIN users u ON u.id = l.user_id AND u.is_active = true
                WHERE l.is_deleted = false
                    ${userScope}
            )${adminStats}
        ) AS data;
        `,
      isAdmin ? [startDate, endDate] : [startDate, endDate, user.userId],
    );

    return res[0].data;
  }

  getUserSupport() {
    return this.connection.query(`
            select * from buyers
        `);
  }

  async insertUserSupport(dto: RequestSong): Promise<any> {
    const { full_name, phone, address } = dto;

    return this.connection.query(
      `
        INSERT INTO buyers (full_name, phone, address)
        VALUES ($1, $2, $3)
      `,
      [full_name, phone, address],
    );
  }

  async getExportLink(linkId: number) {
    const res = await this.connection.query(
      `
        SELECT comment_ids as "commentIds"
        FROM export_link
        WHERE link_id = $1
      `,
      [linkId],
    );

    return res?.[0] ?? [];
  }

  async updateExportLink(linkId: number, commentIds: number[]) {
    return this.connection.query(
      `
            INSERT INTO export_link (link_id, comment_ids)
            VALUES ($1, $2::bigint[])
            ON CONFLICT (link_id)
            DO UPDATE SET
                comment_ids = export_link.comment_ids || (
                SELECT COALESCE(ARRAY(
                    SELECT x
                    FROM UNNEST(EXCLUDED.comment_ids) AS x
                    WHERE NOT (x = ANY(export_link.comment_ids))
                ), '{}')
                )
            RETURNING *;
            `,
      [linkId, commentIds],
    );
  }

  async getFbNumber() {
    const apiKey =
      "76248c24c84a973764d63de9a9a0031bIiFO2LBVE0h39aWMzUJK7fXdCDPmZexT";

    const url = `https://dichvuviavip.com/api/profile.php?api_key=${apiKey}`;

    const response = await fetch(url, {
      method: "GET",
      headers: {
        Accept: "application/json",
        "User-Agent": "Mozilla/5.0",
      },
    });

    if (!response.ok) {
      const text = await response.text();
      throw new Error(`HTTP ${response.status}: ${text}`);
    }

    return await response.json();
  }

  getVpsSpeed() {
    return this.connection.query(`
            select v.ip, v.port, v."type", vs.value  from vps v
            join vps_statistical vs on vs.vps_id  = v.id 
        `);
  }

  // convertUid(uid: string) {
  //     return this.callApi(uid)
  // }

  async loadFbNumber() {
    const fbNumbers = await this.connection.query(`
            select * from fb_number
        `);
    return fbNumbers[0];
  }

  // async callApi(uid: string, retry = 3): Promise<string | number | null> {
  //     try {
  //         // const proxy = await this.proxyService.getRandomProxy();
  //         // if (!proxy) return "error";

  //         const fbNumber = await this.loadFbNumber();
  //         if (!fbNumber) return "error";

  //         // const httpsAgent = getHttpAgent(proxy);

  //         const res = await fetch(
  //         `https://api.fbnumber.com/v1/phone/find-info-by-phone?searchPhone=${uid}`,
  //         {
  //             // agent: httpsAgent,
  //             method: "GET",
  //             headers: {
  //             accept: "application/json, text/plain, */*",
  //             "accept-language": "en-US,en;q=0.9",
  //             authorization: String(fbNumber.value),
  //             priority: "u=1, i",
  //             "sec-ch-ua":
  //                 '"Not;A=Brand";v="8", "Chromium";v="150", "Google Chrome";v="150"',
  //             "sec-ch-ua-mobile": "?0",
  //             "sec-ch-ua-platform": '"macOS"',
  //             "sec-fetch-dest": "empty",
  //             "sec-fetch-mode": "cors",
  //             "sec-fetch-site": "same-site",
  //             "x-lang": "en",
  //             Referer: "https://app.fbnumber.com/",
  //             },
  //         }
  //         );

  //         const result = (await res.json()) as any;

  //         if (result?.status === "success" && result?.data?.number) {
  //         return result.data.number;
  //         }

  //         if (result?.status === "error" && result?.code === "429") {
  //         if (retry > 0) {
  //             console.log(`429 - retry ${4 - retry}/3`);
  //             await new Promise((resolve) => setTimeout(resolve, 1000)); // đợi 1s
  //             return this.callApi(uid, retry - 1);
  //         }

  //         return 429;
  //         }

  //         if (
  //             result?.status === "error" &&
  //             result?.code === "UNAUTHORIZED"
  //         ) {
  //             return "error";
  //         }

  //         return null;
  //     } catch (error) {
  //         console.log(error);
  //         return "error";
  //     }
  // }

  async convertUid(uids: string[]): Promise<Record<string, string>> {
    const token = await this.getToken();
    const formData = new URLSearchParams({
      name: "abc",
      type: "uid2phone",
      method: "from_uids",
      uids: uids.join("\n"),
      fileuids: "",
      _token: token,
    });

    return fetch("https://uidphone.com/convert-uid-to-phone-multi", {
      headers: {
        accept: "*/*",
        "accept-language": "en-US,en;q=0.9",
        "content-type": "application/x-www-form-urlencoded; charset=UTF-8",
        priority: "u=1, i",
        "x-requested-with": "XMLHttpRequest",
        cookie: "ci_session=ktg85gn39h8fnln1mlovcd9p7cle4nt6; request_number=5",
        Referer: "https://uidphone.com/scan-multi",
      },
      body: formData.toString(),
      method: "POST",
    }).then(async (res) => {
      const response: any = await res.json();
      const map: Record<string, string> = {};

      ((response.result as string) ?? "")
        .trim()
        .split("\n")
        .forEach((line) => {
          const [uid, phone] = line.split("|");
          map[uid] = phone;
        });
      return map;
    });
  }

  async getToken() {
    const response = await firstValueFrom(
      this.httpService.get(`http://103.211.206.96:6100/get-token`),
    );
    return response.data;
  }
}
