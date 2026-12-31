
(function () {
    'use strict';

    function getRoleAccess(
        userId = sessionStorage.getItem('userId'),
        department = sessionStorage.getItem('department'),
        position = sessionStorage.getItem('position')
    ) {
        const id = String(userId || '').trim().toUpperCase();
        const dept = String(department || '').trim().toLowerCase();
        const pos = String(position || '').trim().toLowerCase();

        const isHOD = /\b(hod|head of department)\b/i.test(pos);
        const isVGM = /\bvgm\b|vice[\s-]*general[\s-]*manager/i.test(pos);
        const isCEO = /\bceo\b|chief executive/i.test(pos)
            || id.startsWith('CEO');
        const isChairman = pos.includes('chairman')
            || id.startsWith('CHAIR');

        const isManager = !isVGM && (
            pos.includes('manager') || id.startsWith('MGR')
        );

        const isHR = dept === 'hr';
        const isFinance = dept === 'finance';
        const isIT = /\b(it|information technology)\b/i.test(dept);
        const isExecutive = isCEO || isChairman;

        const isSpecialist = pos === 'hr specialist' && ['hr', 'human resources'].includes(dept);
        const canViewApprovalQueue =
            isHOD || isManager || isVGM || isExecutive || isSpecialist;

        const canViewApprovalHistory =
            isSpecialist || ['project manager', 'manager', 'head of department', 'hod', 'vgm', 'ceo', 'chairman'].includes(pos);

        return {
            isHOD,
            isVGM,
            isCEO,
            isChairman,
            isManager,
            isHR,
            isFinance,
            isIT,
            isExecutive,
            canViewApprovalQueue,
            canViewApprovalHistory,
            approvalQueueUrl: isExecutive
                ? 'ceo-approval.html'
                : 'approval-queue.html'
        };
    }

    window.OARoleAccess = {
        getRoleAccess
    };
})();
