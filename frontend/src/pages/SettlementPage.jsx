import { useState, useEffect } from "react"
import axios from "axios"
import {
  Coins, CheckCircle2, Download, FileSpreadsheet, RefreshCw,
  ShieldCheck, AlertCircle, ArrowUpRight, Check, Send, Receipt
} from "lucide-react"
import { API, API_TIMEOUT_MS, getToken } from "../lib/api"
import { THEME, S, R, T, money } from "../theme/tokens"
import { toast } from "../lib/toast"
import {
  Card, PageHeader, Button, TableWrap, Th, Td,
  EmptyState, Input
} from "../components/ui"

export default function SettlementPage({ profile, capabilities = {} }) {
  const [batches, setBatches] = useState([])
  const [itcItems, setItcItems] = useState([])
  const [activeTab, setActiveTab] = useState("batches") // "batches" | "itc"
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const [flash, setFlash] = useState("")
  const [acting, setActing] = useState("")

  // Reconcile dialog
  const [selectedBatch, setSelectedBatch] = useState(null)
  const [utrInput, setUtrInput] = useState("")
  const [reconciling, setReconciling] = useState(false)

  const loadData = async () => {
    setLoading(true)
    setError("")
    try {
      const token = await getToken()
      const headers = { Authorization: `Bearer ${token}` }
      const [bRes, itcRes] = await Promise.allSettled([
        axios.get(`${API}/payout-batches`, { headers, timeout: API_TIMEOUT_MS }),
        axios.get(`${API}/analytics/itc-register`, { headers, timeout: API_TIMEOUT_MS }),
      ])
      if (bRes.status === "fulfilled") {
        setBatches(bRes.value.data.batches || [])
      } else {
        setError(bRes.reason?.response?.data?.detail || "Could not load payout batches.")
      }
      if (itcRes.status === "fulfilled") {
        setItcItems(itcRes.value.data.register || [])
      }
    } catch (e) {
      setError(e.response?.data?.detail || "Could not load settlement data.")
    }
    setLoading(false)
  }

  useEffect(() => { loadData() }, [])

  const handleCreateBatch = async () => {
    setActing("create")
    setError("")
    setFlash("")
    try {
      const token = await getToken()
      const headers = { Authorization: `Bearer ${token}` }
      const res = await axios.post(`${API}/payout-batches`, {}, { headers, timeout: API_TIMEOUT_MS })
      toast.success(`Payout batch #${res.data.batch.id.slice(0, 8)} prepared`)
      await loadData()
    } catch (e) {
      toast.error(e.response?.data?.detail || "Could not prepare payout batch.")
    }
    setActing("")
  }

  const handleReleaseBatch = async (batchId) => {
    setActing(`release-${batchId}`)
    setError("")
    setFlash("")
    try {
      const token = await getToken()
      const headers = { Authorization: `Bearer ${token}` }
      const res = await axios.post(`${API}/payout-batches/${batchId}/release`, {}, { headers, timeout: API_TIMEOUT_MS })
      toast.success(`Batch released · ${res.data.bank_file_name}`)
      await loadData()
    } catch (e) {
      toast.error(e.response?.data?.detail || "Could not release batch. Maker cannot check their own batch.")
    }
    setActing("")
  }

  const handleDownloadBankFile = async (batchId) => {
    try {
      const token = await getToken()
      const res = await axios.get(`${API}/payout-batches/${batchId}/bank-file`, {
        headers: { Authorization: `Bearer ${token}` },
        responseType: "blob",
        timeout: API_TIMEOUT_MS,
      })
      const url = window.URL.createObjectURL(new Blob([res.data]))
      const link = document.createElement("a")
      link.href = url
      link.setAttribute("download", `NEFT_BATCH_${batchId.slice(0, 8)}.csv`)
      document.body.appendChild(link)
      link.click()
      link.remove()
    } catch (e) {
      toast.error("Failed to download bank transfer file.")
    }
  }

  const handleReconcileSubmit = async () => {
    if (!selectedBatch) return
    setReconciling(true)
    setError("")
    setFlash("")
    try {
      const token = await getToken()
      const headers = { Authorization: `Bearer ${token}` }
      const res = await axios.post(
        `${API}/payout-batches/${selectedBatch.id}/reconcile`,
        { default_utr: utrInput.trim() || `UTR-${Date.now().toString().slice(-8)}` },
        { headers, timeout: API_TIMEOUT_MS }
      )
      toast.success(`Batch reconciled · ${res.data.reconciled_count} claims marked Paid`)
      setSelectedBatch(null)
      setUtrInput("")
      await loadData()
    } catch (e) {
      toast.error(e.response?.data?.detail || "Could not reconcile payout batch.")
    }
    setReconciling(false)
  }

  const handleExportAccounting = async () => {
    setActing("export-accounting")
    try {
      const token = await getToken()
      const res = await axios.get(`${API}/analytics/accounting-export.csv`, {
        headers: { Authorization: `Bearer ${token}` },
        responseType: "blob",
        timeout: API_TIMEOUT_MS,
      })
      const url = window.URL.createObjectURL(new Blob([res.data]))
      const link = document.createElement("a")
      link.href = url
      link.setAttribute("download", `audixa_accounting_${new Date().toISOString().slice(0, 10)}.csv`)
      document.body.appendChild(link)
      link.click()
      link.remove()
      window.URL.revokeObjectURL(url)
      toast.success("Accounting CSV exported")
    } catch {
      toast.error("Failed to export accounting CSV.")
    }
    setActing("")
  }

  return (
    <div style={{ padding: `${S.xl}px ${S.xl}px`, maxWidth: 1160, margin: "0 auto" }}>
      <PageHeader
        title="Payout Batches & Settlement"
        subtitle="Dual-authorization maker-checker disbursement pipeline, bank file exports (NEFT/RTGS), and Input Tax Credit (ITC) reconciliation."
        actions={
          <div style={{ display: "flex", gap: S.sm, flexWrap: "wrap" }}>
            <Button onClick={loadData} disabled={loading}>
              <RefreshCw size={14} strokeWidth={1.9} /> Refresh
            </Button>
            <Button onClick={handleExportAccounting} disabled={acting === "export-accounting" || loading}>
              <Download size={14} strokeWidth={1.9} />
              {acting === "export-accounting" ? "Exporting…" : "Accounting CSV"}
            </Button>
            <Button variant="primary" onClick={handleCreateBatch} disabled={acting === "create" || loading}>
              <Coins size={14} strokeWidth={2} />
              {acting === "create" ? "Preparing Batch…" : "Prepare Payout Batch (Maker)"}
            </Button>
          </div>
        }
      />

      {/* Navigation Tabs */}
      <div style={{ display: "flex", gap: 10, marginBottom: S.lg, borderBottom: `1px solid ${THEME.border}`, paddingBottom: 8 }}>
        <button
          onClick={() => setActiveTab("batches")}
          style={{
            background: activeTab === "batches" ? THEME.creole : "transparent",
            color: activeTab === "batches" ? THEME.accent : THEME.textSecond,
            border: `1px solid ${activeTab === "batches" ? THEME.creole : THEME.border}`,
            padding: "8px 16px",
            borderRadius: R.sm,
            fontWeight: 600,
            fontSize: 13,
            cursor: "pointer",
            display: "flex",
            alignItems: "center",
            gap: 6
          }}
        >
          <FileSpreadsheet size={15} /> Payout Batches
        </button>
        <button
          onClick={() => setActiveTab("itc")}
          style={{
            background: activeTab === "itc" ? THEME.creole : "transparent",
            color: activeTab === "itc" ? THEME.accent : THEME.textSecond,
            border: `1px solid ${activeTab === "itc" ? THEME.creole : THEME.border}`,
            padding: "8px 16px",
            borderRadius: R.sm,
            fontWeight: 600,
            fontSize: 13,
            cursor: "pointer",
            display: "flex",
            alignItems: "center",
            gap: 6
          }}
        >
          <Receipt size={15} /> GST ITC Tax Register ({itcItems.length})
        </button>
      </div>

      {activeTab === "batches" ? (
        <Card title="Disbursement Pipeline" pad={false}>
          {loading ? (
            <EmptyState title="Loading payout batches…" />
          ) : !batches.length ? (
            <EmptyState
              icon={<ShieldCheck size={26} strokeWidth={1.4} color={THEME.green} />}
              title="No Payout Batches Yet"
              hint="When claims reach Approved, click 'Prepare Payout Batch' to aggregate them for disbursement."
            />
          ) : (
            <TableWrap>
              <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 760 }}>
                <thead>
                  <tr>
                    <Th>Batch ID</Th>
                    <Th>Claims</Th>
                    <Th align="right">Total ({profile?.company_currency || "Base"})</Th>
                    <Th>Status</Th>
                    <Th>Prepared By (Maker)</Th>
                    <Th>Released By (Checker)</Th>
                    <Th align="right">Actions</Th>
                  </tr>
                </thead>
                <tbody>
                  {batches.map(b => {
                    const isMaker = String(b.prepared_by) === String(profile?.id)
                    return (
                      <tr key={b.id} style={{ borderBottom: `1px solid ${THEME.border}` }}>
                        <Td style={{ fontWeight: 600, color: THEME.textPrimary }}>
                          #{b.id.slice(0, 8)}
                        </Td>
                        <Td>{b.claims_count || "—"}</Td>
                        <Td align="right" mono style={{ fontWeight: 700 }}>
                          {money(b.total_amount_inr || 0, profile?.company_currency)}
                        </Td>
                        <Td>
                          <span style={{
                            display: "inline-block",
                            padding: "3px 8px",
                            borderRadius: R.pill,
                            fontSize: 11,
                            fontWeight: 700,
                            textTransform: "uppercase",
                            background: b.status === "reconciled" ? "#ecfdf5" : (b.status === "released" ? "#eff6ff" : "#fffbeb"),
                            color: b.status === "reconciled" ? "#065f46" : (b.status === "released" ? "#1e40af" : "#92400e"),
                            border: `1px solid ${b.status === "reconciled" ? "#a7f3d0" : (b.status === "released" ? "#bfdbfe" : "#fde68a")}`
                          }}>
                            {b.status}
                          </span>
                        </Td>
                        <Td style={{ fontSize: 12, color: THEME.textSecond }}>
                          {b.maker_name || (b.prepared_by ? `User ${b.prepared_by.slice(0, 6)}` : "—")}
                          {isMaker && <span style={{ fontSize: 10, color: THEME.accent, marginLeft: 4 }}>(You)</span>}
                        </Td>
                        <Td style={{ fontSize: 12, color: THEME.textSecond }}>
                          {b.checker_name || (b.released_by ? `User ${b.released_by.slice(0, 6)}` : "Pending Checker")}
                        </Td>
                        <Td align="right">
                          <div style={{ display: "flex", gap: 6, justifyContent: "flex-end" }}>
                            {b.status === "created" && (
                              <Button
                                variant="primary"
                                disabled={acting === `release-${b.id}` || isMaker}
                                onClick={() => handleReleaseBatch(b.id)}
                                title={isMaker ? "Dual authorization: A different user must check and release this batch." : "Authorize and release payout file"}
                              >
                                <CheckCircle2 size={13} />
                                {acting === `release-${b.id}` ? "Releasing…" : "Release (Checker)"}
                              </Button>
                            )}
                            {b.status === "released" && (
                              <>
                                <Button onClick={() => handleDownloadBankFile(b.id)}>
                                  <Download size={13} /> Bank CSV
                                </Button>
                                <Button variant="primary" onClick={() => setSelectedBatch(b)}>
                                  <Check size={13} /> Reconcile UTR
                                </Button>
                              </>
                            )}
                            {b.status === "reconciled" && (
                              <Button onClick={() => handleDownloadBankFile(b.id)}>
                                <Download size={13} /> Bank CSV
                              </Button>
                            )}
                          </div>
                        </Td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </TableWrap>
          )}
        </Card>
      ) : (
        <Card title="India GST · Input Tax Credit (ITC) Eligible Register" pad={false}>
          {!itcItems.length ? (
            <EmptyState
              icon={<Receipt size={26} strokeWidth={1.4} color={THEME.accent} />}
              title="No ITC Eligible Invoices Yet"
              hint="When receipts carrying supplier and matching buyer GSTINs are scanned, tax credits are captured here."
            />
          ) : (
            <TableWrap>
              <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 800 }}>
                <thead>
                  <tr>
                    <Th>Expense / Merchant</Th>
                    <Th>Supplier GSTIN</Th>
                    <Th>Buyer GSTIN</Th>
                    <Th>HSN / SAC</Th>
                    <Th align="right">Invoice Total</Th>
                    <Th align="right">Recoverable Tax</Th>
                    <Th>Tax Breakdown</Th>
                  </tr>
                </thead>
                <tbody>
                  {itcItems.map((item, idx) => (
                    <tr key={item.expense_id || idx} style={{ borderBottom: `1px solid ${THEME.border}` }}>
                      <Td style={{ fontWeight: 600, color: THEME.textPrimary }}>
                        {item.merchant_name || "Vendor"}
                        <div style={{ fontSize: 11, color: THEME.textMuted }}>{item.category}</div>
                      </Td>
                      <Td mono style={{ fontSize: 12 }}>{item.supplier_gstin || "—"}</Td>
                      <Td mono style={{ fontSize: 12 }}>{item.buyer_gstin || "—"}</Td>
                      <Td mono style={{ fontSize: 12 }}>{item.hsn_sac || "—"}</Td>
                      <Td align="right" mono>{money(item.total_amount || 0, profile?.company_currency)}</Td>
                      <Td align="right" mono style={{ fontWeight: 700, color: THEME.green }}>
                        {money(item.tax_amount || 0, profile?.company_currency)}
                      </Td>
                      <Td style={{ fontSize: 11, color: THEME.textSecond }}>
                        CGST: ₹{item.tax_breakdown?.cgst || 0} | SGST: ₹{item.tax_breakdown?.sgst || 0} | IGST: ₹{item.tax_breakdown?.igst || 0}
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
          )}
        </Card>
      )}

      {/* Reconcile Modal */}
      {selectedBatch && (
        <div style={{
          position: "fixed", inset: 0, background: "rgba(31, 14, 6, 0.4)",
          backdropFilter: "blur(4px)", zIndex: 1200, display: "flex",
          alignItems: "center", justifyContent: "center", padding: 20
        }}>
          <div style={{
            background: THEME.surface, borderRadius: R.md, width: "100%", maxWidth: 480,
            border: `1px solid ${THEME.border}`, padding: 24, boxShadow: "0 16px 36px rgba(0,0,0,0.18)"
          }}>
            <h3 style={{ margin: "0 0 8px", fontSize: 18, color: THEME.textPrimary, fontWeight: 700 }}>
              Reconcile Bank Payout #{selectedBatch.id.slice(0, 8)}
            </h3>
            <p style={{ margin: "0 0 16px", fontSize: 13, color: THEME.textSecond, lineHeight: 1.5 }}>
              Enter the bank UTR reference or statement transaction number to mark all claims in this batch as officially Paid.
            </p>

            <Input
              label="Bank Reference / UTR Number"
              value={utrInput}
              placeholder="e.g. UTR20260919088421"
              onChange={e => setUtrInput(e.target.value)}
              style={{ marginBottom: 16 }}
            />

            <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}>
              <Button onClick={() => setSelectedBatch(null)} disabled={reconciling}>
                Cancel
              </Button>
              <Button variant="primary" onClick={handleReconcileSubmit} disabled={reconciling}>
                <CheckCircle2 size={14} />
                {reconciling ? "Matching UTR…" : "Confirm Settlement"}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
