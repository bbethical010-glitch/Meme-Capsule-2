import { useState } from "react";
import type { HumanJudgeSlot, SuperMemeItem } from "./curateSuperApi";
import CuratorResolveModal from "./CuratorResolveModal";

interface CuratorComparisonTableProps {
  memes: SuperMemeItem[];
  roster?: HumanJudgeSlot[];
  loading: boolean;
  onRefresh: () => void;
}

const DEFAULT_ROSTER: HumanJudgeSlot[] = [
  { username: "judge1", user_id: "user-judge1", display_name: "Judge One" },
  { username: "judge2", user_id: "user-judge2", display_name: "Judge Two" },
  { username: "judge3", user_id: "user-judge3", display_name: "Judge Three" }
];

function formatPurgeRemaining(purgeAt: string): string {
  const diff = new Date(purgeAt).getTime() - Date.now();
  if (diff <= 0) return "PURGE DUE";
  const days = Math.floor(diff / (1000 * 60 * 60 * 24));
  const hours = Math.floor((diff % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60));
  return `PURGES IN ${days}d ${hours}h`;
}

function findHumanVoteForSlot(
  meme: SuperMemeItem,
  slot: HumanJudgeSlot,
  slotIndex: number
) {
  return meme.judges.find((j) => {
    if (j.username && j.username.toLowerCase() === slot.username) return true;
    if (j.user_id === slot.user_id) return true;
    if (j.user_id === `user-judge${slotIndex + 1}`) return true;
    const uname = j.user_name.toLowerCase();
    if (slot.username === "judge1" && uname.includes("one")) return true;
    if (slot.username === "judge2" && uname.includes("two")) return true;
    if (slot.username === "judge3" && uname.includes("three")) return true;
    return false;
  });
}

export default function CuratorComparisonTable({
  memes,
  roster,
  loading,
  onRefresh
}: CuratorComparisonTableProps) {
  const [selectedMeme, setSelectedMeme] = useState<SuperMemeItem | null>(null);
  const judgeRoster = roster && roster.length > 0 ? roster : DEFAULT_ROSTER;

  const getStatusColor = (status: string | null | undefined) =>
    status === "keep" ? "#34C759" : status === "excluded" ? "#FF3B30" : "#FF9F0A";

  const getStatusBadge = (status: string, corpusStatus?: string) => {
    const effective = corpusStatus || status;
    switch (effective) {
      case "active":
        return <span style={{ background: "#34C759", color: "#121212", padding: "2px 6px", fontFamily: "Anton", fontSize: "10px" }}>✓ ACTIVE</span>;
      case "archive":
        return <span style={{ background: "#f4c300", color: "#121212", padding: "2px 6px", fontFamily: "Anton", fontSize: "10px" }}>ARCHIVE (VOTING)</span>;
      case "draft":
        return <span style={{ background: "#8e8e93", color: "#121212", padding: "2px 6px", fontFamily: "Anton", fontSize: "10px" }}>DRAFT (AI PENDING)</span>;
      case "excluded":
        return <span style={{ background: "#FF3B30", color: "#fff", padding: "2px 6px", fontFamily: "Anton", fontSize: "10px" }}>EXCLUDED</span>;
      case "conflict":
        return <span style={{ background: "#FF9500", color: "#121212", padding: "2px 6px", fontFamily: "Anton", fontSize: "10px" }}>⚠️ 1:1:1 CONFLICT</span>;
      default:
        return <span style={{ background: "#262626", color: "#888", padding: "2px 6px", fontFamily: "Anton", fontSize: "10px" }}>{String(effective).toUpperCase()}</span>;
    }
  };

  const renderArchiveConsensusSummary = (m: SuperMemeItem) => {
    const humanVotes = m.human_votes_count ?? m.judges.length;
    const t = m.human_tallies;

    if (t?.is_two_zero_keep) {
      return (
        <div style={{ fontSize: "11px" }}>
          <div style={{ color: "#34C759", fontWeight: "bold" }}>2/3 Votes • 2:0 KEEP READY</div>
          <div style={{ color: "#8fdba6", fontSize: "10px" }}>Mathematically Keep (Eligible for Hold-to-Resolve or waiting J3)</div>
        </div>
      );
    }
    if (t?.is_two_zero_exclude) {
      return (
        <div style={{ fontSize: "11px" }}>
          <div style={{ color: "#FF6961", fontWeight: "bold" }}>2/3 Votes • 2:0 EXCL LEAD</div>
          <div style={{ color: "#aaa", fontSize: "10px" }}>Awaiting J3 (3:0 Purge vs 2:1 7d-Exclude)</div>
        </div>
      );
    }
    if (t?.is_two_zero_duplicate) {
      return (
        <div style={{ fontSize: "11px" }}>
          <div style={{ color: "#FF9F0A", fontWeight: "bold" }}>2/3 Votes • 2:0 DUP LEAD</div>
          <div style={{ color: "#aaa", fontSize: "10px" }}>Awaiting Judge 3 confirmation</div>
        </div>
      );
    }
    if (t?.is_tie_split) {
      return (
        <div style={{ fontSize: "11px" }}>
          <div style={{ color: "#FF9500", fontWeight: "bold" }}>2/3 Votes • ⚖️ 1:1 SPLIT</div>
          <div style={{ color: "#ccc", fontSize: "10px" }}>Disagreement — awaiting 3rd human tie-break</div>
        </div>
      );
    }
    if (humanVotes >= 3) {
      return (
        <div style={{ fontSize: "11px" }}>
          <div style={{ color: "#38bdf8", fontWeight: "bold" }}>{humanVotes}/3 Human Votes (Backlog)</div>
          <div style={{ color: "#aaa", fontSize: "10px" }}>Ready to settle via consensus</div>
        </div>
      );
    }
    if (humanVotes === 1) {
      return (
        <div style={{ fontSize: "11px" }}>
          <div style={{ color: "#f4c300", fontWeight: "bold" }}>1/3 Human Votes</div>
          <div style={{ color: "#888", fontSize: "10px" }}>Needs 2 more human reviews</div>
        </div>
      );
    }
    return (
      <div style={{ fontSize: "11px" }}>
        <div style={{ color: "#8e8e93", fontWeight: "bold" }}>0/3 Human Votes</div>
        <div style={{ color: "#666", fontSize: "10px" }}>{m.ai_judge ? "AI pre-evaluated only" : "Awaiting human & AI review"}</div>
      </div>
    );
  };

  return (
    <div style={{ background: "#181818", border: "1px solid #333", overflowX: "auto" }}>
      <table style={{ width: "100%", borderCollapse: "collapse", textAlign: "left", fontSize: "12px" }}>
        <thead>
          <tr style={{ background: "#222", borderBottom: "2px solid #9b30ff", color: "#f4c300", fontFamily: "Anton", letterSpacing: "0.5px" }}>
            <th style={{ padding: "12px 14px", width: "80px" }}>PREVIEW</th>
            <th style={{ padding: "12px 14px", width: "210px" }}>MEME INFO</th>
            <th style={{ padding: "12px 14px", width: "135px" }}>CORPUS STATE</th>
            <th style={{ padding: "12px 14px" }}>JUDGES DECISIONS (3 HUMAN + AI ADVISORY)</th>
            <th style={{ padding: "12px 14px", width: "205px" }}>CONSENSUS / REASON</th>
            <th style={{ padding: "12px 14px", width: "135px", textAlign: "right" }}>ACTION</th>
          </tr>
        </thead>
        <tbody>
          {loading ? (
            <tr>
              <td colSpan={6} style={{ padding: "40px", textAlign: "center", color: "#888" }}>
                LOADING MEME COMPARISONS...
              </td>
            </tr>
          ) : memes.length === 0 ? (
            <tr>
              <td colSpan={6} style={{ padding: "40px", textAlign: "center", color: "#888" }}>
                NO MEMES FOUND IN THIS FILTER.
              </td>
            </tr>
          ) : (
            memes.map((m) => {
              const matchedIds = new Set<string>();
              const slotVotes = judgeRoster.map((slot, idx) => {
                const vote = findHumanVoteForSlot(m, slot, idx);
                if (vote) matchedIds.add(vote.user_id);
                return { slot, vote };
              });
              const extraHumanVotes = m.judges.filter((j) => !matchedIds.has(j.user_id));

              return (
                <tr
                  key={m.id}
                  style={{ borderBottom: "1px solid #282828", transition: "background 0.15s" }}
                  onMouseEnter={(e) => (e.currentTarget.style.background = "#1f1d24")}
                  onMouseLeave={(e) => (e.currentTarget.style.background = "transparent")}
                >
                  {/* Thumbnail */}
                  <td style={{ padding: "10px 14px" }}>
                    <img
                      src={m.image_url}
                      alt={m.title}
                      loading="lazy"
                      decoding="async"
                      onError={(e) => {
                        const target = e.currentTarget;
                        target.style.display = "none";
                        const parent = target.parentElement;
                        if (parent && !parent.querySelector(".img-fallback")) {
                          const fb = document.createElement("div");
                          fb.className = "img-fallback";
                          fb.style.cssText = "width:60px;height:60px;display:flex;flex-direction:column;align-items:center;justify-content:center;background:#181818;border:1px solid #444;color:#ff3b30;font-size:9px;";
                          fb.innerHTML = `<span style="font-size:16px;">⚠️</span><span>Missing</span>`;
                          parent.appendChild(fb);
                        }
                      }}
                      style={{ width: "60px", height: "60px", objectFit: "cover", background: "#121212", border: "1px solid #444" }}
                    />
                  </td>

                  {/* Info */}
                  <td style={{ padding: "10px 14px" }}>
                    <div style={{ fontFamily: "monospace", fontSize: "11px", color: "#888" }}>{m.id}</div>
                    <div style={{ fontWeight: "bold", color: "#fff", marginTop: "2px" }}>{m.title}</div>
                  </td>

                  {/* State Badge */}
                  <td style={{ padding: "10px 14px" }}>
                    {getStatusBadge(m.consensus_status, m.corpus_status)}
                  </td>

                  {/* All 4 Judges Decision Matrix (3 Designated Humans + AI Advisory) */}
                  <td style={{ padding: "10px 14px" }}>
                    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(145px, 1fr))", gap: "6px" }}>
                      {slotVotes.map(({ slot, vote }) => (
                        <div
                          key={slot.username}
                          style={{
                            background: vote ? "#242424" : "#181818",
                            border: vote ? `1px solid ${getStatusColor(vote.corpus_status)}55` : "1px dashed #333",
                            padding: "5px 8px",
                            fontSize: "11px"
                          }}
                        >
                          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "6px" }}>
                            <strong style={{ color: vote ? "#fff" : "#777", fontSize: "11px" }}>
                              {slot.display_name}
                            </strong>
                            {vote ? (
                              <span
                                style={{
                                  color: getStatusColor(vote.corpus_status),
                                  fontWeight: "bold",
                                  textTransform: "uppercase",
                                  fontSize: "10px"
                                }}
                              >
                                {vote.corpus_status}
                              </span>
                            ) : (
                              <span style={{ color: "#666", fontSize: "10px", fontFamily: "monospace" }}>
                                PENDING
                              </span>
                            )}
                          </div>
                          {vote ? (
                            <>
                              {vote.topics.length > 0 && (
                                <div style={{ fontSize: "10px", color: "#aaa", marginTop: "2px" }}>
                                  {vote.topics.join(", ")}
                                </div>
                              )}
                              {vote.duplicate_of && (
                                <div style={{ fontSize: "10px", color: "#FF9F0A", fontFamily: "monospace" }}>
                                  → {vote.duplicate_of}
                                </div>
                              )}
                            </>
                          ) : (
                            <div style={{ fontSize: "10px", color: "#555", marginTop: "2px" }}>
                              Not yet reviewed
                            </div>
                          )}
                        </div>
                      ))}

                      {extraHumanVotes.map((j) => (
                        <div
                          key={j.user_id}
                          style={{
                            background: "#242424",
                            border: `1px solid ${getStatusColor(j.corpus_status)}55`,
                            padding: "5px 8px",
                            fontSize: "11px"
                          }}
                        >
                          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "6px" }}>
                            <strong style={{ color: "#f4c300", fontSize: "11px" }}>{j.user_name}</strong>
                            <span style={{ color: getStatusColor(j.corpus_status), fontWeight: "bold", textTransform: "uppercase", fontSize: "10px" }}>
                              {j.corpus_status}
                            </span>
                          </div>
                          {j.topics.length > 0 && (
                            <div style={{ fontSize: "10px", color: "#aaa", marginTop: "2px" }}>{j.topics.join(", ")}</div>
                          )}
                        </div>
                      ))}

                      {/* Separated AI Judge Advisory Card */}
                      <div
                        style={{
                          background: "#1c1926",
                          border: "1px dashed #6b46c1",
                          padding: "5px 8px",
                          fontSize: "11px"
                        }}
                      >
                        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "6px" }}>
                          <strong style={{ color: "#c084fc", fontSize: "11px" }}>AI Judge</strong>
                          {m.ai_judge?.corpus_status ? (
                            <span
                              style={{
                                color: getStatusColor(m.ai_judge.corpus_status),
                                fontWeight: "bold",
                                textTransform: "uppercase",
                                fontSize: "10px"
                              }}
                            >
                              {m.ai_judge.corpus_status}
                            </span>
                          ) : m.ai_judge?.error ? (
                            <span style={{ color: "#FF3B30", fontSize: "10px", fontWeight: "bold" }}>FAILED</span>
                          ) : (
                            <span style={{ color: "#777", fontSize: "10px", fontFamily: "monospace" }}>NONE</span>
                          )}
                        </div>
                        {m.ai_judge?.topics && m.ai_judge.topics.length > 0 ? (
                          <div style={{ fontSize: "10px", color: "#aaa", marginTop: "2px" }}>
                            {m.ai_judge.topics.join(", ")}
                          </div>
                        ) : (
                          <div style={{ fontSize: "10px", color: "#666", marginTop: "2px" }}>
                            {m.ai_judge?.corpus_status ? "Advisory only" : "No AI review"}
                          </div>
                        )}
                      </div>
                    </div>
                  </td>

                  {/* Consensus / Reason */}
                  <td style={{ padding: "10px 14px" }}>
                    {m.corpus_status === "excluded" && (
                      <div style={{ color: "#FF3B30", fontSize: "11px" }}>
                        <div>Reason: {m.exclusion_reason || "consensus"}</div>
                      </div>
                    )}
                    {m.corpus_status === "conflict" && (
                      <div style={{ color: "#FF9500", fontSize: "11px", fontWeight: "bold" }}>
                        1:1:1 SPLIT ACROSS JUDGES
                      </div>
                    )}
                    {m.corpus_status === "active" && (
                      <div style={{ color: "#34C759", fontSize: "11px" }}>
                        Keep Consensus (Live in App)
                      </div>
                    )}
                    {m.corpus_status === "archive" && renderArchiveConsensusSummary(m)}
                    {m.corpus_status === "draft" && (
                      <div style={{ color: "#8e8e93", fontSize: "11px" }}>
                        Intake Draft (Awaiting AI)
                      </div>
                    )}
                  </td>

                  {/* Action */}
                  <td style={{ padding: "10px 14px", textAlign: "right" }}>
                    {m.corpus_status === "excluded" ? (
                      <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: "4px" }}>
                        {m.purge_at && (
                          <span style={{ fontSize: "10px", color: "#ff3b30", fontFamily: "monospace", fontWeight: "bold" }}>
                            {formatPurgeRemaining(m.purge_at)}
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() => setSelectedMeme(m)}
                          style={{
                            background: "#262626",
                            color: "#fff",
                            border: "1px solid #FF3B30",
                            padding: "4px 8px",
                            fontFamily: "Anton",
                            fontSize: "11px",
                            cursor: "pointer"
                          }}
                        >
                          EDIT VOTE
                        </button>
                      </div>
                    ) : m.corpus_status === "conflict" ? (
                      <button
                        type="button"
                        onClick={() => setSelectedMeme(m)}
                        style={{
                          background: "#9b30ff",
                          color: "#fff",
                          border: "1px solid #f4c300",
                          padding: "6px 12px",
                          fontFamily: "Anton",
                          fontSize: "11px",
                          cursor: "pointer"
                        }}
                      >
                        ARBITRATE ➔
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setSelectedMeme(m)}
                        style={{
                          background: "#262626",
                          color: m.human_tallies?.is_two_zero_keep ? "#34C759" : "#ccc",
                          border: `1px solid ${m.human_tallies?.is_two_zero_keep ? "#34C759" : "#444"}`,
                          padding: "4px 8px",
                          fontFamily: "Anton",
                          fontSize: "10px",
                          cursor: "pointer"
                        }}
                      >
                        {m.corpus_status === "archive" ? "INSPECT / RESOLVE" : "VIEW"}
                      </button>
                    )}
                  </td>
                </tr>
              );
            })
          )}
        </tbody>
      </table>

      {selectedMeme && (
        <CuratorResolveModal
          meme={selectedMeme}
          onClose={() => setSelectedMeme(null)}
          onResolved={onRefresh}
        />
      )}
    </div>
  );
}
