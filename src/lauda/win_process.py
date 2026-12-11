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
