"""Pausa da árvore do worker no Windows, incluindo o redirecionador do venv."""
from __future__ import annotations

import ctypes
import sys
from ctypes import wintypes
from typing import Any


def _children(root: int) -> list[int]:
    if sys.platform != 'win32':
        return []

    class Entry(ctypes.Structure):
        _fields_ = [
            ('dwSize', wintypes.DWORD), ('cntUsage', wintypes.DWORD),
            ('th32ProcessID', wintypes.DWORD), ('th32DefaultHeapID', ctypes.c_size_t),
            ('th32ModuleID', wintypes.DWORD), ('cntThreads', wintypes.DWORD),
            ('th32ParentProcessID', wintypes.DWORD), ('pcPriClassBase', wintypes.LONG),
            ('dwFlags', wintypes.DWORD), ('szExeFile', wintypes.WCHAR * 260),
        ]

    kernel = ctypes.windll.kernel32
    kernel.CreateToolhelp32Snapshot.restype = wintypes.HANDLE
    kernel.CreateToolhelp32Snapshot.argtypes = [wintypes.DWORD, wintypes.DWORD]
    kernel.CloseHandle.argtypes = [wintypes.HANDLE]
    kernel.Process32FirstW.argtypes = [wintypes.HANDLE, ctypes.POINTER(Entry)]
    kernel.Process32NextW.argtypes = [wintypes.HANDLE, ctypes.POINTER(Entry)]
    snapshot = kernel.CreateToolhelp32Snapshot(2, 0)
    if snapshot in (None, ctypes.c_void_p(-1).value):
        raise OSError('Não consegui enumerar os processos do worker.')
    parents: dict[int, int] = {}
    try:
        entry = Entry()
        entry.dwSize = ctypes.sizeof(entry)
        ok = kernel.Process32FirstW(snapshot, ctypes.byref(entry))
        while ok:
            parents[entry.th32ProcessID] = entry.th32ParentProcessID
            ok = kernel.Process32NextW(snapshot, ctypes.byref(entry))
    finally:
        kernel.CloseHandle(snapshot)
    ordered = [root]
    for parent in ordered:
        ordered.extend(pid for pid, owner in parents.items() if owner == parent and pid not in ordered)
    return ordered


def suspend_tree(process: Any) -> bool:
    if sys.platform != 'win32':
        return False
    kernel = ctypes.windll.kernel32
    kernel.OpenProcess.restype = wintypes.HANDLE
    kernel.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
    kernel.CloseHandle.argtypes = [wintypes.HANDLE]
    ctypes.windll.ntdll.NtSuspendProcess.argtypes = [wintypes.HANDLE]
    ctypes.windll.ntdll.NtResumeProcess.argtypes = [wintypes.HANDLE]
    handles: list[tuple[int, Any]] = []
    try:
        seen: set[int] = set()
        # Suspende pais antes dos filhos. Repete a enumeração para pegar filhos
        # criados entre a primeira fotografia e a suspensão do pai.
        while True:
            fresh = [pid for pid in _children(process.pid) if pid not in seen]
            if not fresh:
                break
            for pid in fresh:
                seen.add(pid)
                handle = kernel.OpenProcess(0x0800 | 0x00100000, False, pid)
                if not handle:
                    if pid == process.pid:
                        raise OSError('Não consegui abrir o worker para pausar.')
                    continue  # Um subprocesso curto pode já ter terminado.
                if ctypes.windll.ntdll.NtSuspendProcess(handle) != 0:
                    kernel.CloseHandle(handle)
                    raise OSError('Não consegui suspender toda a árvore do worker.')
                handles.append((pid, handle))
        process._lauda_suspended_handles = handles
        return bool(handles)
    except Exception:
        for _pid, handle in reversed(handles):
            ctypes.windll.ntdll.NtResumeProcess(handle)
            kernel.CloseHandle(handle)
        return False


def resume_tree(process: Any) -> bool:
    if sys.platform != 'win32':
        return False
    handles = getattr(process, '_lauda_suspended_handles', [])
    kernel = ctypes.windll.kernel32
    kernel.WaitForSingleObject.argtypes = [wintypes.HANDLE, wintypes.DWORD]
    kernel.CloseHandle.argtypes = [wintypes.HANDLE]
    ctypes.windll.ntdll.NtResumeProcess.argtypes = [wintypes.HANDLE]
    remaining = []
    for pid, handle in reversed(handles):
        if kernel.WaitForSingleObject(handle, 0) == 0:
            kernel.CloseHandle(handle)
            continue
        status = ctypes.windll.ntdll.NtResumeProcess(handle)
        if status == 0:
            ctypes.windll.kernel32.CloseHandle(handle)
        else:
            remaining.append((pid, handle))
    process._lauda_suspended_handles = list(reversed(remaining))
    return not remaining


def create_kill_on_close_job(*, allow_breakaway: bool = False) -> int | None:
    """Cria um Job Object do Windows configurado para encerrar filhos ao fechar."""
    if sys.platform != 'win32':
        return None
    kernel = ctypes.windll.kernel32

    class BasicLimit(ctypes.Structure):
        _fields_ = [
            ('PerProcessUserTimeLimit', ctypes.c_int64),
            ('PerJobUserTimeLimit', ctypes.c_int64),
            ('LimitFlags', wintypes.DWORD),
            ('MinimumWorkingSetSize', ctypes.c_size_t),
            ('MaximumWorkingSetSize', ctypes.c_size_t),
            ('ActiveProcessLimit', wintypes.DWORD),
            ('Affinity', ctypes.c_size_t),
            ('PriorityClass', wintypes.DWORD),
            ('SchedulingClass', wintypes.DWORD),
        ]

    class IoCounters(ctypes.Structure):
        _fields_ = [
            ('ReadOperationCount', ctypes.c_uint64),
            ('WriteOperationCount', ctypes.c_uint64),
            ('OtherOperationCount', ctypes.c_uint64),
            ('ReadTransferCount', ctypes.c_uint64),
            ('WriteTransferCount', ctypes.c_uint64),
            ('OtherTransferCount', ctypes.c_uint64),
        ]

    class ExtendedLimit(ctypes.Structure):
        _fields_ = [
            ('BasicLimitInformation', BasicLimit),
            ('IoInfo', IoCounters),
            ('ProcessMemoryLimit', ctypes.c_size_t),
            ('JobMemoryLimit', ctypes.c_size_t),
            ('PeakProcessMemoryUsed', ctypes.c_size_t),
            ('PeakJobMemoryUsed', ctypes.c_size_t),
        ]

    kernel.CreateJobObjectW.restype = wintypes.HANDLE
    kernel.CreateJobObjectW.argtypes = [ctypes.c_void_p, wintypes.LPCWSTR]
    kernel.SetInformationJobObject.restype = wintypes.BOOL
    kernel.SetInformationJobObject.argtypes = [wintypes.HANDLE, ctypes.c_int, ctypes.c_void_p, wintypes.DWORD]
    kernel.CloseHandle.argtypes = [wintypes.HANDLE]

    job = kernel.CreateJobObjectW(None, None)
    if not job:
        return None
    info = ExtendedLimit()
    info.BasicLimitInformation.LimitFlags = 0x2000  # JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
    if allow_breakaway:
        info.BasicLimitInformation.LimitFlags |= 0x0800  # JOB_OBJECT_LIMIT_BREAKAWAY_OK
    if not kernel.SetInformationJobObject(job, 9, ctypes.byref(info), ctypes.sizeof(info)):
        kernel.CloseHandle(job)
        return None
    return int(job)


def assign_process_to_job(job: int | None, process: Any) -> bool:
    """Associa um Popen a um Job Object existente, se disponível."""
    if sys.platform != 'win32' or not job:
        return False
    handle = getattr(process, '_handle', None)
    if not handle:
        return False
    kernel = ctypes.windll.kernel32
    kernel.AssignProcessToJobObject.restype = wintypes.BOOL
    kernel.AssignProcessToJobObject.argtypes = [wintypes.HANDLE, wintypes.HANDLE]
    return bool(kernel.AssignProcessToJobObject(wintypes.HANDLE(job), wintypes.HANDLE(int(handle))))


def assign_self_to_kill_on_close_job(*, allow_breakaway: bool = False) -> int | None:
    """Associa o processo atual a um Job Object para encerrar descendentes ao morrer."""
    if sys.platform != 'win32':
        return None
    job = create_kill_on_close_job(allow_breakaway=allow_breakaway)
    if not job:
        return None
    kernel = ctypes.windll.kernel32
    kernel.GetCurrentProcess.restype = wintypes.HANDLE
    kernel.AssignProcessToJobObject.restype = wintypes.BOOL
    kernel.AssignProcessToJobObject.argtypes = [wintypes.HANDLE, wintypes.HANDLE]
    if not kernel.AssignProcessToJobObject(wintypes.HANDLE(job), kernel.GetCurrentProcess()):
        close_job(job)
        return None
    return job


def close_job(job: int | None) -> None:
    """Fecha o handle de um Job Object criado por `create_kill_on_close_job`."""
    if sys.platform != 'win32' or not job:
        return
    kernel = ctypes.windll.kernel32
    kernel.CloseHandle.argtypes = [wintypes.HANDLE]
    kernel.CloseHandle(wintypes.HANDLE(job))


def wait_for_pid_exit(pid: int) -> bool:
    """Bloqueia até que o processo `pid` encerre (Windows). Retorna False se não aplicável."""
    if sys.platform != 'win32' or pid <= 0:
        return False
    kernel = ctypes.windll.kernel32
    kernel.OpenProcess.restype = wintypes.HANDLE
    kernel.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
    kernel.WaitForSingleObject.restype = wintypes.DWORD
    kernel.WaitForSingleObject.argtypes = [wintypes.HANDLE, wintypes.DWORD]
    kernel.CloseHandle.argtypes = [wintypes.HANDLE]
    handle = kernel.OpenProcess(0x00100000, False, pid)  # SYNCHRONIZE
    if not handle:
        return True  # Já não existe ou inacessível.
    try:
        kernel.WaitForSingleObject(handle, 0xFFFFFFFF)
        return True
    finally:
        kernel.CloseHandle(handle)


def terminate_descendants(root_pid: int) -> None:
    """Encerra todos os descendentes de `root_pid` no Windows (folhas antes dos pais)."""
    if sys.platform != 'win32' or root_pid <= 0:
        return
    try:
        pids = _children(root_pid)
    except OSError:
        return
    kernel = ctypes.windll.kernel32
    kernel.OpenProcess.restype = wintypes.HANDLE
    kernel.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
    kernel.TerminateProcess.restype = wintypes.BOOL
    kernel.TerminateProcess.argtypes = [wintypes.HANDLE, wintypes.UINT]
    kernel.CloseHandle.argtypes = [wintypes.HANDLE]
    for pid in reversed(pids):
        if pid == root_pid:
            continue
        handle = kernel.OpenProcess(0x0001, False, pid)  # PROCESS_TERMINATE
        if handle:
            try:
                kernel.TerminateProcess(handle, 1)
            finally:
                kernel.CloseHandle(handle)
