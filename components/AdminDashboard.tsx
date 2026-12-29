
import React, { useState, useEffect } from 'react';
import { User, SystemStats, QuizHistoryItem, TokenUsage, FeedbackRecord, ChatRecord } from '../types';
import { getAllUsers, getSystemStats, deleteUser, getUserHistory, auth, getAllHistory, assignMissingQuestionCodes } from '../services/dataService';
import { getAllFeedback } from '../services/feedbackService';
import { getAllChatHistory } from '../services/chatHistoryService';
import * as XLSX from 'xlsx';

interface AdminDashboardProps {
  onClose: () => void;
}


export const AdminDashboard: React.FC<AdminDashboardProps> = ({ onClose }) => {
  const [users, setUsers] = useState<User[]>([]);
  const [allHistory, setAllHistory] = useState<(QuizHistoryItem & { uid: string; id: string })[]>([]);
  const [systemStats, setSystemStats] = useState<SystemStats>({ 
    totalGuests: 0, 
    totalViewed: 0, 
    totalSolved: 0,
    totalGuestSolved: 0
  });
  const [allFeedback, setAllFeedback] = useState<FeedbackRecord[]>([]);
  const [allChats, setAllChats] = useState<ChatRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedUser, setSelectedUser] = useState<User | null>(null);
  const [userHistory, setUserHistory] = useState<QuizHistoryItem[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [expandedHistoryIdx, setExpandedHistoryIdx] = useState<number | null>(null);

  useEffect(() => {
    fetchData();
  }, []);

  const fetchData = async () => {
    setLoading(true);
    try {
      const [fetchedUsers, fetchedStats, fetchedHistory, fetchedFeedback, fetchedChats] = await Promise.all([
        getAllUsers(),
        getSystemStats(),
        getAllHistory(),
        getAllFeedback(),
        getAllChatHistory()
      ]);
      console.log("Fetched users:", fetchedUsers);
      setUsers(fetchedUsers);
      setSystemStats(fetchedStats);
      setAllHistory(fetchedHistory);

      // Older records predate running codes (Q001, ...): number them, oldest first.
      // Kept separate so a failure here never blocks the dashboard.
      if (fetchedHistory.some(h => !h.questionCode)) {
        try {
          const assigned = await assignMissingQuestionCodes(fetchedHistory);
          setAllHistory(fetchedHistory.map(h => assigned[h.id] ? { ...h, questionCode: assigned[h.id] } : h));
        } catch (error) {
          console.error("Failed to assign question codes:", error);
        }
      }
      setAllFeedback(fetchedFeedback);
      setAllChats(fetchedChats);
    } catch (error) {
      console.error("Failed to fetch admin data:", error);
    } finally {
      setLoading(false);
    }
  };

  const memberTotalSolved = users.reduce((acc, u) => acc + (u.stats.totalSolved || 0), 0);
  const memberTotalViewed = users.reduce((acc, u) => acc + (u.stats.totalViewed || 0), 0);

  // Same rules as the Excel export: answer checking is summed from every submission
  // (quizFeedback); older exercises without per-submission records fall back to the
  // usage on the quizHistory record. Chatbot usage (chatHistory) is added on top.
  const calculateTotalCost = () => {
    const costUSDOf = (usage?: TokenUsage) =>
      ((usage?.promptTokens || 0) * 0.000000075) + ((usage?.completionTokens || 0) * 0.0000003);
    const historyIdsWithSubmissions = new Set(allFeedback.map(f => f.historyId));
    const checkUSD =
      allFeedback.reduce((acc, f) => acc + costUSDOf(f.usage), 0) +
      allHistory
        .filter(h => !historyIdsWithSubmissions.has(h.id))
        .reduce((acc, h) => acc + costUSDOf(h.usage), 0);
    const chatUSD = allChats.reduce((acc, c) => acc + costUSDOf(c.usage), 0);
    const usd = checkUSD + chatUSD;
    return { usd, thb: usd * 36.5, checkTHB: checkUSD * 36.5, chatTHB: chatUSD * 36.5 };
  };

  const totalCost = calculateTotalCost();

  const handleExportExcel = async () => {
    setLoading(true);
    try {
      const [allHistory, allFeedback, allChats] = await Promise.all([
        getAllHistory(),
        getAllFeedback(),
        getAllChatHistory()
      ]);

      const userMap = users.reduce((acc, u) => {
        acc[u.uid] = u;
        return acc;
      }, {} as Record<string, User>);
      const usernameOf = (uid: string) => userMap[uid]?.username || uid;
      const nameOf = (uid: string) => userMap[uid]?.name || '';

      // Excel rejects cells longer than 32,767 characters
      const cell = (text?: string) => {
        const value = text || '';
        return value.length > 32000 ? value.slice(0, 32000) + '\n...[ตัดข้อความ]' : value;
      };
      const dateOf = (ts?: number) => ts ? new Date(ts).toLocaleDateString('th-TH') : '';
      const timeOf = (ts?: number) => ts ? new Date(ts).toLocaleTimeString('th-TH') : '';
      const hms = (seconds: number) => {
        const h = Math.floor(seconds / 3600);
        const m = Math.floor((seconds % 3600) / 60);
        const s = seconds % 60;
        return [h, m, s].map(n => String(n).padStart(2, '0')).join(':');
      };

      // Pricing: $0.075/1M input, $0.30/1M output; approx. 36.5 THB/USD
      const costUSDOf = (usage?: TokenUsage) =>
        ((usage?.promptTokens || 0) * 0.000000075) + ((usage?.completionTokens || 0) * 0.0000003);
      // prefix distinguishes answer-checking vs chatbot columns where both appear in one row
      const tokenColumns = (usage?: TokenUsage, prefix = '') => {
        const costUSD = costUSDOf(usage);
        return {
          [`${prefix}Prompt Tokens`]: usage?.promptTokens || 0,
          [`${prefix}Completion Tokens`]: usage?.completionTokens || 0,
          [`${prefix}Total Tokens`]: usage?.totalTokens || 0,
          [`${prefix}Estimated Cost (USD)`]: costUSD.toFixed(6),
          [`${prefix}Estimated Cost (THB)`]: (costUSD * 36.5).toFixed(4)
        };
      };
      const sumUsage = (usages: (TokenUsage | undefined)[]): TokenUsage => usages.reduce<TokenUsage>((acc, u) => ({
        promptTokens: acc.promptTokens + (u?.promptTokens || 0),
        completionTokens: acc.completionTokens + (u?.completionTokens || 0),
        totalTokens: acc.totalTokens + (u?.totalTokens || 0)
      }), { promptTokens: 0, completionTokens: 0, totalTokens: 0 });

      // Group submissions and chats by exercise (historyId)
      const groupBy = <T extends { historyId: string }>(rows: T[]) => rows.reduce((acc, r) => {
        (acc[r.historyId] = acc[r.historyId] || []).push(r);
        return acc;
      }, {} as Record<string, T[]>);
      const feedbackByHistory = groupBy(allFeedback);
      const chatsByHistory = groupBy(allChats);

      // Exercises in chronological order per learner; sheets 2 and 3 follow the same order
      // Running code (Q001, ...) is the exercise ID people see; the document ID is the fallback
      const codeOf = (h: { id: string; questionCode?: string }) => h.questionCode || h.id;

      const historyInfo = allHistory.map(h => {
        const submissions = feedbackByHistory[h.id] || [];
        const chats = chatsByHistory[h.id] || [];
        // Older records have no startedAt: timestamp was set on the last submit, timeSpent after start
        const startedAt = h.startedAt ?? (h.timestamp - (h.timeSpent || 0) * 1000);
        const lastActivity = Math.max(
          h.timestamp,
          h.lastActiveAt || 0,
          ...submissions.map(f => f.timestamp),
          ...chats.map(c => c.answerTimestamp || c.questionTimestamp)
        );
        // A continued exercise spans several sessions (possibly days apart), so its wall-clock span
        // would count the gaps; use the time accumulated across sessions instead.
        const totalSeconds = h.resumeCount
          ? (h.timeSpent || 0)
          : Math.max(h.timeSpent || 0, Math.round((lastActivity - startedAt) / 1000));
        // Older records have no per-submission data: fall back to the usage stored on the history record
        const checkUsage = submissions.length ? sumUsage(submissions.map(f => f.usage)) : (h.usage || undefined);
        const chatUsage = sumUsage(chats.map(c => c.usage));
        return { h, submissions, chats, startedAt, lastActivity, totalSeconds, checkUsage, chatUsage };
      }).sort((a, b) =>
        usernameOf(a.h.uid).localeCompare(usernameOf(b.h.uid)) || a.startedAt - b.startedAt
      );

      // Sheet 1: overview — one row per exercise
      const overviewData = historyInfo.map(({ h, submissions, chats, startedAt, lastActivity, totalSeconds, checkUsage, chatUsage }) => ({
        'รหัสโจทย์ (ID)': codeOf(h),
        'รหัสสมาชิก (Username)': usernameOf(h.uid),
        'ชื่อผู้เรียน': nameOf(h.uid),
        'หัวเรื่องแบบฝึกหัด': h.topic,
        'โจทย์แบบฝึกหัด': h.title,
        'รายละเอียดโจทย์': cell(h.description),
        'สิ่งที่โจทย์ต้องการ': cell((h.requirements || []).join('\n')),
        'ผลลัพธ์ที่คาดหวัง': cell(h.expectedOutput),
        'ระดับความยาก': h.difficulty || '',
        'จำนวนครั้งที่ส่งคำตอบ': Math.max(h.attempts || 0, submissions.length),
        'จำนวนครั้งที่ถาม AI Chatbot': chats.length,
        'สถานะการทำแบบฝึกหัด': h.isCorrect ? 'สำเร็จ' : 'ไม่สำเร็จ',
        'จำนวนครั้งที่กลับมาทำต่อ': h.resumeCount || 0,
        'Code ที่บันทึกไว้ (ยังไม่ได้ส่ง)': h.isCorrect ? '' : cell(h.draftCode),
        'คำตอบล่าสุดของผู้เรียน': cell(h.userCode),
        'คำใบ้จาก AI ล่าสุด (หรือโค้ดเดิมถ้าตอบถูก)': cell(h.correctedCode),
        'วันที่เริ่ม': dateOf(startedAt),
        'เวลาเริ่ม': timeOf(startedAt),
        'วันที่ทำงานล่าสุด': dateOf(lastActivity),
        'เวลาทำงานล่าสุด': timeOf(lastActivity),
        'ระยะเวลาทั้งหมด (วินาที)': totalSeconds,
        'ระยะเวลาทั้งหมด (ชม:นาที:วินาที)': hms(totalSeconds),
        ...tokenColumns(checkUsage, 'ตรวจคำตอบ: '),
        ...tokenColumns(chatUsage, 'AI Chatbot: '),
        ...tokenColumns(sumUsage([checkUsage, chatUsage]), 'รวม: ')
      }));

      // Sheet 2: every submission, with the submitted code and the system's response
      const submissionData = historyInfo.flatMap(({ h, submissions }) =>
        [...submissions].sort((a, b) => a.attemptNumber - b.attemptNumber || a.timestamp - b.timestamp).map(f => ({
          'รหัสโจทย์ (ID)': codeOf(h),
          'รหัสสมาชิก (Username)': usernameOf(f.uid),
          'หัวเรื่องแบบฝึกหัด': f.topic,
          'โจทย์แบบฝึกหัด': f.title,
          'ระดับความยาก': f.difficulty || '',
          'ครั้งที่ส่งคำตอบ': f.attemptNumber,
          'วันที่ส่ง': dateOf(f.timestamp),
          'เวลาที่ส่ง': timeOf(f.timestamp),
          'Code ที่ส่ง': cell(f.userCode),
          'ผลการตรวจ': f.isCorrect ? 'ถูกต้อง' : 'ไม่ถูกต้อง',
          'Response จากระบบ (Feedback)': cell(f.feedback),
          'คำใบ้จาก AI (หรือโค้ดเดิมถ้าตอบถูก)': cell(f.correctedCode),
          'บรรทัดที่ AI ชี้จุดผิด': (f.errorLines || []).join(', '),
          'แหล่งอ้างอิงจาก AI': (f.sources || []).map(s => `${s.title}: ${s.uri}`).join('\n'),
          ...tokenColumns(f.usage)
        }))
      );

      // Sheet 3: every question to the AI chatbot and its answer
      const chatData = historyInfo.flatMap(({ h, chats }) =>
        [...chats].sort((a, b) => a.questionTimestamp - b.questionTimestamp).map(c => ({
          'รหัสโจทย์ (ID)': codeOf(h),
          'รหัสสมาชิก (Username)': usernameOf(c.uid),
          'หัวเรื่องแบบฝึกหัด': c.topic,
          'โจทย์แบบฝึกหัด': c.title,
          'ระดับความยาก': c.difficulty || '',
          'ครั้งที่ถาม': c.messageNumber,
          'วันที่ถาม': dateOf(c.questionTimestamp),
          'เวลาที่ถาม': timeOf(c.questionTimestamp),
          'คำถามของผู้เรียน': cell(c.question),
          'วันที่ตอบ': dateOf(c.answerTimestamp),
          'เวลาที่ตอบ': timeOf(c.answerTimestamp),
          'คำตอบของ AI': cell(c.answer),
          'Code ในขณะที่ถาม': cell(c.codeAtQuestion),
          ...tokenColumns(c.usage)
        }))
      );

      // Sheet 4: member list
      const memberData = users.map(u => ({
        'ชื่อ': u.name,
        'Username': u.username,
        'สถานะ': u.role,
        'กดสุ่มโจทย์ (ครั้ง)': u.stats.totalViewed || 0,
        'ทำได้สำเร็จ (ข้อ)': u.stats.totalSolved || 0,
        'วันที่สมัคร': new Date(u.createdAt).toLocaleDateString('th-TH')
      }));

      // Sheet 5: system-wide summary (token totals match the sum of the overview sheet)
      const checkTotal = sumUsage(historyInfo.map(i => i.checkUsage));
      const chatTotal = sumUsage(historyInfo.map(i => i.chatUsage));
      const grandTotal = sumUsage([checkTotal, chatTotal]);
      const difficultyCounts = allHistory.reduce((acc, h) => {
        const key = h.difficulty || 'ไม่ระบุ';
        acc[key] = (acc[key] || 0) + 1;
        return acc;
      }, {} as Record<string, number>);

      const summaryData = [
        { 'หัวข้อ': 'จำนวนสมาชิก (Members)', 'ค่า': users.length },
        { 'หัวข้อ': 'จำนวนผู้เยี่ยมชม (Guests)', 'ค่า': systemStats.totalGuests },
        { 'หัวข้อ': 'จำนวนโจทย์ที่ Guest ทำสำเร็จ', 'ค่า': systemStats.totalGuestSolved },
        { 'หัวข้อ': 'สรุปจำนวนครั้งที่สมาชิกกดสุ่มโจทย์', 'ค่า': memberTotalViewed },
        { 'หัวข้อ': 'สรุปจำนวนโจทย์ที่สมาชิกทำสำเร็จ', 'ค่า': memberTotalSolved },
        { 'หัวข้อ': 'จำนวนครั้งที่สุ่มโจทย์ระดับ Beginner', 'ค่า': difficultyCounts['Beginner'] || 0 },
        { 'หัวข้อ': 'จำนวนครั้งที่สุ่มโจทย์ระดับ Intermediate', 'ค่า': difficultyCounts['Intermediate'] || 0 },
        { 'หัวข้อ': 'จำนวนครั้งที่สุ่มโจทย์ระดับ Advanced', 'ค่า': difficultyCounts['Advanced'] || 0 },
        { 'หัวข้อ': 'จำนวนครั้งที่ส่งคำตอบทั้งหมด', 'ค่า': allFeedback.length },
        { 'หัวข้อ': 'จำนวนครั้งที่ถาม AI Chatbot ทั้งหมด', 'ค่า': allChats.length },
        { 'หัวข้อ': 'Total Tokens (การตรวจคำตอบ)', 'ค่า': checkTotal.totalTokens },
        { 'หัวข้อ': 'Estimated Cost การตรวจคำตอบ (THB)', 'ค่า': (costUSDOf(checkTotal) * 36.5).toFixed(4) },
        { 'หัวข้อ': 'Total Tokens (AI Chatbot)', 'ค่า': chatTotal.totalTokens },
        { 'หัวข้อ': 'Estimated Cost AI Chatbot (THB)', 'ค่า': (costUSDOf(chatTotal) * 36.5).toFixed(4) },
        { 'หัวข้อ': 'Total Tokens รวมทั้งหมด', 'ค่า': grandTotal.totalTokens },
        { 'หัวข้อ': 'Estimated Cost รวมทั้งหมด (USD)', 'ค่า': costUSDOf(grandTotal).toFixed(6) },
        { 'หัวข้อ': 'Estimated Cost รวมทั้งหมด (THB)', 'ค่า': (costUSDOf(grandTotal) * 36.5).toFixed(4) }
      ];

      // json_to_sheet emits no header row for an empty array; keep the headers anyway
      const toSheet = (rows: Record<string, unknown>[], headers: string[]) =>
        rows.length ? XLSX.utils.json_to_sheet(rows) : XLSX.utils.aoa_to_sheet([headers]);

      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, toSheet(overviewData, ['รหัสโจทย์ (ID)']), "ภาพรวม");
      XLSX.utils.book_append_sheet(wb, toSheet(submissionData, ['รหัสโจทย์ (ID)', 'ครั้งที่ส่งคำตอบ', 'Code ที่ส่ง', 'ผลการตรวจ']), "ประวัติการทำโจทย์");
      XLSX.utils.book_append_sheet(wb, toSheet(chatData, ['รหัสโจทย์ (ID)', 'ครั้งที่ถาม', 'คำถามของผู้เรียน', 'คำตอบของ AI']), "ประวัติการถามตอบ AI");
      XLSX.utils.book_append_sheet(wb, toSheet(memberData, ['ชื่อ', 'Username', 'สถานะ', 'กดสุ่มโจทย์ (ครั้ง)', 'ทำได้สำเร็จ (ข้อ)', 'วันที่สมัคร']), "รายชื่อสมาชิก");
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(summaryData), "สรุปภาพรวม");

      const reportDate = new Date().toISOString().split('T')[0];
      XLSX.writeFile(wb, `CodeGuru_Learning_Log_${reportDate}.xlsx`);
    } catch (error) {
      console.error("Export failed:", error);
      alert("ไม่สามารถส่งออกข้อมูลได้");
    } finally {
      setLoading(false);
    }
  };

  const [deleteConfirm, setDeleteConfirm] = useState<{ uid: string, name: string } | null>(null);

  const handleDeleteUser = async (uid: string, name: string) => {
    // Prevent self-deletion
    const currentUid = auth.currentUser?.uid;
    if (uid === currentUid) {
      alert("คุณไม่สามารถลบตัวเองได้");
      return;
    }
    setDeleteConfirm({ uid, name });
  };

  const confirmDelete = async () => {
    if (!deleteConfirm) return;
    
    const { uid, name } = deleteConfirm;
    setDeleteConfirm(null);
    
    try {
      setLoading(true);
      await deleteUser(uid);
      setUsers(prev => prev.filter(u => u.uid !== uid));
      if (selectedUser?.uid === uid) setSelectedUser(null);
      alert(`ลบผู้ใช้ "${name}" เรียบร้อยแล้ว`);
    } catch (error: any) {
      console.error("Delete failed:", error);
      let message = "ไม่สามารถลบผู้ใช้ได้";
      try {
        const errData = JSON.parse(error.message);
        message = `เกิดข้อผิดพลาด: ${errData.error} (${errData.operationType})`;
      } catch (e) {
        message = `เกิดข้อผิดพลาด: ${error.message || "Unknown error"}`;
      }
      alert(message);
    } finally {
      setLoading(false);
    }
  };

  const handleViewHistory = async (user: User) => {
    setSelectedUser(user);
    setLoadingHistory(true);
    setExpandedHistoryIdx(null);
    try {
      const history = await getUserHistory(user.uid);
      setUserHistory(history);
    } catch (error) {
      console.error("Failed to fetch user history:", error);
    } finally {
      setLoadingHistory(false);
    }
  };

  const formatTime = (seconds: number) => {
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const s = seconds % 60;
    const parts = [];
    if (h > 0) parts.push(`${h} ชม.`);
    if (m > 0 || h > 0) parts.push(`${m} นาที`);
    parts.push(`${s} วินาที`);
    return parts.join(' ');
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4 animate-fade-in font-sans">
      <div className="bg-white rounded-2xl shadow-2xl max-w-5xl w-full max-h-[90vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="bg-blue-600 p-6 flex justify-between items-center text-white shrink-0">
          <div>
            <h2 className="text-2xl font-bold font-display">Admin Dashboard</h2>
            <p className="text-blue-100 text-sm">ระบบจัดการหลังบ้าน</p>
          </div>
          <div className="flex gap-2">
            <button 
              onClick={handleExportExcel}
              className="bg-white text-blue-600 px-4 py-2 rounded-lg text-sm font-bold shadow-md hover:bg-blue-50 transition-colors flex items-center gap-2"
            >
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 10v6m0 0l-3-3m3 3l3-3m2 8H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" /></svg>
              Export Excel
            </button>
            <button 
              onClick={onClose}
              className="p-2 hover:bg-blue-700 rounded-lg transition-colors"
            >
              <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-hidden flex">
          {/* Main Content */}
          <div className="flex-1 overflow-y-auto p-8 bg-slate-50">
            {loading ? (
              <div className="flex items-center justify-center py-20">
                <div className="w-10 h-10 border-4 border-blue-600 border-t-transparent rounded-full animate-spin"></div>
              </div>
            ) : (
              <>
                {/* Stats Overview */}
                <div className="grid grid-cols-1 md:grid-cols-4 gap-4 mb-6">
                  <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
                    <div className="text-slate-500 text-[10px] font-bold uppercase tracking-wider">จำนวนสมาชิก (Members)</div>
                    <div className="text-2xl font-bold text-blue-600 mt-1">{users.length}</div>
                  </div>
                  <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
                    <div className="text-slate-500 text-[10px] font-bold uppercase tracking-wider">จำนวนผู้เยี่ยมชม (Guests)</div>
                    <div className="text-2xl font-bold text-purple-600 mt-1">{systemStats.totalGuests}</div>
                  </div>
                  <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
                    <div className="text-slate-500 text-[10px] font-bold uppercase tracking-wider">โจทย์ที่ Guest ทำสำเร็จ</div>
                    <div className="text-2xl font-bold text-green-600 mt-1">{systemStats.totalGuestSolved}</div>
                  </div>
                  <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
                    <div className="text-slate-500 text-[10px] font-bold uppercase tracking-wider">ประมาณการค่าใช้จ่าย AI</div>
                    <div className="text-2xl font-bold text-amber-600 mt-1">฿{totalCost.thb.toFixed(2)}</div>
                    <div className="text-[10px] text-slate-400 mt-1">${totalCost.usd.toFixed(4)} USD</div>
                    <div className="text-[10px] text-slate-400">
                      ตรวจคำตอบ ฿{totalCost.checkTHB.toFixed(2)} · Chatbot ฿{totalCost.chatTHB.toFixed(2)}
                    </div>
                  </div>
                </div>

                {/* Member Summary Stats */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-8">
                  <div className="bg-blue-50 p-5 rounded-2xl border border-blue-100 flex justify-between items-center">
                    <div>
                      <div className="text-blue-800 font-bold text-sm mb-1">สรุปจำนวนครั้งที่สมาชิกกดสุ่มโจทย์</div>
                      <div className="text-3xl font-black text-blue-900">{memberTotalViewed} <span className="text-sm font-normal text-blue-600">ครั้ง</span></div>
                    </div>
                    <div className="bg-blue-100 p-3 rounded-full text-blue-600">
                      <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" /><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" /></svg>
                    </div>
                  </div>
                  <div className="bg-green-50 p-5 rounded-2xl border border-green-100 flex justify-between items-center">
                    <div>
                      <div className="text-green-800 font-bold text-sm mb-1">สรุปจำนวนโจทย์ที่สมาชิกทำสำเร็จ</div>
                      <div className="text-3xl font-black text-green-900">{memberTotalSolved} <span className="text-sm font-normal text-green-600">ข้อ</span></div>
                    </div>
                    <div className="bg-green-100 p-3 rounded-full text-green-600">
                      <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
                    </div>
                  </div>
                </div>

                {/* User Table */}
                <div className="flex justify-between items-center mb-4">
                  <h3 className="font-bold text-slate-800 font-display">รายละเอียดรายบุคคล</h3>
                  <div className="text-xs text-slate-400">พบ {users.length} รายการ</div>
                </div>
                <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm text-left">
                      <thead className="text-xs text-slate-500 uppercase bg-slate-50 border-b border-slate-200 font-display">
                        <tr>
                          <th className="px-6 py-3">ชื่อ / Username</th>
                          <th className="px-6 py-3">สถานะ</th>
                          <th className="px-6 py-3 text-center">กดสุ่มโจทย์ (ครั้ง)</th>
                          <th className="px-6 py-3 text-center">ทำได้สำเร็จ (ข้อ)</th>
                          <th className="px-6 py-3 text-right">จัดการ</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {users.map((u) => (
                          <tr key={u.uid} className={`hover:bg-slate-50 transition-colors ${selectedUser?.uid === u.uid ? 'bg-blue-50' : ''}`}>
                            <td className="px-6 py-4">
                              <div className="font-bold text-slate-900">{u.name}</div>
                              <div className="text-slate-400 text-xs">@{u.username}</div>
                            </td>
                            <td className="px-6 py-4">
                              <span className={`px-2 py-1 rounded text-xs font-bold ${
                                u.role === 'ADMIN' ? 'bg-slate-100 text-slate-700' : 'bg-blue-100 text-blue-700'
                              }`}>
                                {u.role}
                              </span>
                            </td>
                            <td className="px-6 py-4 text-center font-mono">{u.stats.totalViewed || 0}</td>
                            <td className="px-6 py-4 text-center font-mono font-bold text-green-600">{u.stats.totalSolved}</td>
                            <td className="px-6 py-4 text-right">
                              <div className="flex justify-end gap-2">
                                <button 
                                  onClick={() => handleViewHistory(u)}
                                  className="p-2 text-blue-600 hover:bg-blue-100 rounded-lg transition-colors"
                                  title="ดูประวัติ"
                                >
                                  <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
                                </button>
                                <button 
                                  onClick={() => handleDeleteUser(u.uid, u.name)}
                                  className="p-2 text-red-600 hover:bg-red-100 rounded-lg transition-colors"
                                  title="ลบผู้ใช้"
                                >
                                  <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" /></svg>
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </>
            )}
          </div>

          {/* Sidebar - User History */}
          {selectedUser && (
            <div className="w-80 border-l border-slate-200 bg-white flex flex-col shrink-0 animate-slide-in-right">
              <div className="p-4 border-b border-slate-100 flex justify-between items-center bg-slate-50">
                <div>
                  <h4 className="font-bold text-slate-800">ประวัติการฝึกฝน</h4>
                  <p className="text-[10px] text-slate-500">{selectedUser.name}</p>
                </div>
                <button 
                  onClick={() => setSelectedUser(null)}
                  className="p-1 hover:bg-slate-200 rounded-full transition-colors"
                >
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
                </button>
              </div>
              
              <div className="flex-1 overflow-y-auto p-4 space-y-3">
                {loadingHistory ? (
                  <div className="flex flex-col items-center justify-center py-10 gap-2">
                    <div className="w-6 h-6 border-2 border-blue-600 border-t-transparent rounded-full animate-spin"></div>
                    <span className="text-xs text-slate-400">กำลังโหลด...</span>
                  </div>
                ) : userHistory.length === 0 ? (
                  <div className="text-center py-10">
                    <div className="text-slate-300 mb-2">
                      <svg className="w-10 h-10 mx-auto" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" /></svg>
                    </div>
                    <p className="text-xs text-slate-400">ยังไม่มีประวัติการฝึกฝน</p>
                  </div>
                ) : (
                  userHistory.map((item, idx) => (
                    <div key={idx} className="bg-slate-50 border border-slate-100 rounded-lg overflow-hidden">
                      <div className="p-3">
                        <div className="flex items-center justify-between mb-1">
                          <div className="flex items-center gap-1">
                            <span className="text-[9px] font-bold text-blue-600 bg-blue-50 px-1 py-0.5 rounded uppercase">{item.topic}</span>
                            <span className={`text-[9px] font-bold px-1 py-0.5 rounded border ${
                              item.difficulty === 'Beginner' ? 'bg-green-50 text-green-600 border-green-100' :
                              item.difficulty === 'Intermediate' ? 'bg-yellow-50 text-yellow-600 border-yellow-100' :
                              'bg-red-50 text-red-600 border-red-100'
                            }`}>
                              {item.difficulty}
                            </span>
                          </div>
                          <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded ${
                            item.isCorrect ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'
                          }`}>
                            {item.isCorrect ? 'สำเร็จ' : 'ไม่สำเร็จ'}
                          </span>
                        </div>
                        <div className="text-xs font-bold text-slate-800 mb-1 line-clamp-1" title={item.title}>
                          {item.title}
                        </div>
                        <div className="flex flex-col gap-1 text-[10px] text-slate-400">
                          <div className="flex justify-between">
                            <span>พยายาม: <span className="text-slate-600 font-bold">{item.attempts} ครั้ง</span></span>
                            <span>{new Date(item.timestamp).toLocaleDateString('th-TH')}</span>
                          </div>
                          <div className="text-slate-600 font-bold">
                            เวลา: {formatTime(item.timeSpent)}
                          </div>
                          {item.usage && (
                            <div className="mt-1 pt-1 border-t border-slate-200 text-[9px] text-slate-400 flex justify-between">
                              <span>{item.usage.totalTokens} tokens</span>
                              <span className="text-amber-600">฿{((item.usage.promptTokens * 0.000000075 + item.usage.completionTokens * 0.0000003) * 36.5).toFixed(4)}</span>
                            </div>
                          )}
                        </div>
                      </div>
                      {item.userCode && (
                        <>
                          <button
                            onClick={() => setExpandedHistoryIdx(expandedHistoryIdx === idx ? null : idx)}
                            className="w-full flex items-center justify-between px-3 py-1.5 bg-white border-t border-slate-100 text-[9px] font-bold text-slate-500 hover:bg-slate-50 transition-colors"
                          >
                            <span className="flex items-center gap-1">
                              <svg className="w-2.5 h-2.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 20l4-16m4 4l4 4-4 4M6 16l-4-4 4-4" /></svg>
                              คำตอบล่าสุด
                            </span>
                            <svg className={`w-2.5 h-2.5 transition-transform ${expandedHistoryIdx === idx ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" /></svg>
                          </button>
                          {expandedHistoryIdx === idx && (
                            <pre className="p-2 text-[9px] font-mono bg-slate-900 text-green-400 overflow-x-auto max-h-48 whitespace-pre-wrap break-words leading-relaxed border-t border-slate-200">{item.userCode}</pre>
                          )}
                        </>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Delete Confirmation Modal */}
      {deleteConfirm && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4 animate-fade-in">
          <div className="bg-white rounded-2xl shadow-2xl max-w-sm w-full overflow-hidden p-6 text-center">
            <div className="w-16 h-16 bg-red-100 text-red-600 rounded-full flex items-center justify-center mx-auto mb-4">
              <svg className="w-8 h-8" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" /></svg>
            </div>
            <h3 className="text-xl font-bold text-slate-800 mb-2">ยืนยันการลบผู้ใช้?</h3>
            <p className="text-slate-500 text-sm mb-6">
              คุณแน่ใจหรือไม่ว่าต้องการลบผู้ใช้ <span className="font-bold text-slate-800">"{deleteConfirm.name}"</span>? 
              ข้อมูลประวัติทั้งหมดจะถูกลบออกถาวร
            </p>
            <div className="flex gap-3">
              <button
                onClick={() => setDeleteConfirm(null)}
                className="flex-1 px-4 py-2 bg-slate-100 text-slate-600 rounded-xl font-bold hover:bg-slate-200 transition-colors"
              >
                ยกเลิก
              </button>
              <button
                onClick={confirmDelete}
                className="flex-1 px-4 py-2 bg-red-600 text-white rounded-xl font-bold hover:bg-red-700 transition-colors shadow-lg shadow-red-200"
              >
                ยืนยันการลบ
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
